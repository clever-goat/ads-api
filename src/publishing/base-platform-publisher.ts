import { Logger } from '@nestjs/common';
import { WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { Post, PostStatus } from '../posts/post.model';
import { MediaAsset } from '../media-assets/media-asset.model';
import { Group } from '../groups/group.model';
import { AppLoggerService } from '../app-logger/app-logger.service';
import { SocialConnectionsService } from '../social-connections/social-connections.service';
import { PlatformAdapterRegistry } from '../social-connections/platform-adapters/platform-adapter.registry';
import { TokenRefreshService } from '../social-connections/token-refresh.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationCategory } from '../notifications/notification.model';
import type { PublishJobData } from './publish-job.interface';

export interface PublishResult {
  platformPostId: string;
}

export interface PublishContext {
  post: Post;
  accessToken: string;
  externalAccountId: string;
}

/**
 * Abstract base class for all platform publishers.
 * Handles the common flow: load post → load social connection → publish → update status → log.
 * Subclasses only implement publishToPlatform().
 */
export abstract class BasePlatformPublisher extends WorkerHost {
  protected abstract readonly platformName: string;
  protected readonly logger = new Logger(this.constructor.name);

  constructor(
    @InjectModel(Post)
    protected readonly postModel: typeof Post,
    @InjectModel(Group)
    protected readonly groupModel: typeof Group,
    protected readonly appLogger: AppLoggerService,
    protected readonly socialConnections: SocialConnectionsService,
    protected readonly adapterRegistry: PlatformAdapterRegistry,
    protected readonly tokenRefresh: TokenRefreshService,
    protected readonly notifications: NotificationsService,
  ) {
    super();
  }

  /**
   * Platform-specific API call — the only method subclasses need to implement.
   * Receives the post + decrypted access token + external account ID.
   */
  abstract publishToPlatform(ctx: PublishContext): Promise<PublishResult>;

  async process(job: Job<PublishJobData>): Promise<PublishResult> {
    const { postId, platform, groupId } = job.data;
    const startTime = Date.now();

    this.logger.log(
      `Publishing post ${postId} to ${platform} (attempt ${job.attemptsMade + 1}/${job.opts.attempts})`,
    );

    // 1. Load post (with media asset if attached)
    const post = await this.postModel.findByPk(postId, {
      include: [{ model: MediaAsset, required: false }],
    });
    if (!post) throw new Error(`Post ${postId} not found`);
    if (post.status === PostStatus.PUBLISHED) {
      this.logger.warn(`Post ${postId} already published, skipping`);
      return { platformPostId: 'already-published' };
    }

    // 2. Load social connection + decrypt token
    const connection =
      await this.socialConnections.findConnectedByGroupAndPlatform(
        groupId,
        platform,
      );

    if (!connection) {
      throw new Error(
        `No connected ${platform} account found for group ${groupId}. ` +
          'The user needs to connect a social account first.',
      );
    }

    const { accessToken } = await this.socialConnections.findWithTokens(
      connection.id,
    );

    if (!accessToken) {
      throw new Error(
        `Social connection ${connection.id} has no access token. ` +
          'Token may have been wiped — reconnection needed.',
      );
    }

    // 3. Platform-specific publish
    const result = await this.publishToPlatform({
      post,
      accessToken,
      externalAccountId: connection.externalAccountId,
    });

    // 4. Update post status
    await post.update({
      status: PostStatus.PUBLISHED,
      publishedAt: new Date(),
      platformPostId: result.platformPostId,
    });

    // 5. Log success
    const duration = Date.now() - startTime;
    void this.appLogger.log({
      module: 'publisher',
      action: 'publish_success',
      durationMs: duration,
      data: { postId, platform, platformPostId: result.platformPostId },
    });

    this.logger.log(`Published post ${postId} to ${platform} in ${duration}ms`);

    return result;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<PublishJobData>, error: Error) {
    const { postId, platform, groupId } = job.data;
    const attemptsAllowed = job.opts.attempts ?? 3;
    const isLastAttempt = job.attemptsMade >= attemptsAllowed;

    // Platform-specific error classification. Auth errors shortcut retries
    // (the token isn't going to heal on its own) and flip the connection to
    // expired so the user gets a reconnect prompt. We also treat a
    // classified auth error as terminal for the post regardless of attempt
    // count — retrying with the same bad token wastes a publish slot.
    const adapter = this.adapterRegistry.get(platform);
    const classified = adapter?.classifyError(error);
    const isAuthError = classified?.kind === 'auth';
    const terminal = isLastAttempt || isAuthError || classified?.kind === 'permanent';

    this.logger.error(
      `Failed to publish post ${postId} to ${platform} ` +
        `(attempt ${job.attemptsMade}/${attemptsAllowed}, kind=${classified?.kind ?? 'unclassified'}): ` +
        error.message,
    );

    void this.appLogger.log({
      module: 'publisher',
      action: terminal ? 'publish_failed_final' : 'publish_failed_retry',
      level: 'error',
      data: {
        postId,
        platform,
        attempt: job.attemptsMade,
        kind: classified?.kind,
        errorCode: classified?.code,
        error: error.message,
      },
    });

    if (terminal) {
      void this.handleTerminalFailure({
        postId,
        platform,
        groupId,
        errorMessage: error.message,
        authError: isAuthError,
      });
    }
  }

  /**
   * Terminal-path side effects: mark the post failed, flip the connection
   * expired if this was an auth error, and notify the user. Kept out of the
   * hot path so a notification hiccup never blocks BullMQ from releasing
   * the job.
   */
  private async handleTerminalFailure(ctx: {
    postId: string;
    platform: string;
    groupId: string;
    errorMessage: string;
    authError: boolean;
  }): Promise<void> {
    // Only mark FAILED if not already — gate notifications on this transition
    // so retries after an auth error don't fire duplicate POST_FAILED pushes.
    let transitioned = false;
    try {
      const [affected] = await this.postModel.update(
        { status: PostStatus.FAILED },
        {
          where: {
            id: ctx.postId,
            status: { [Op.notIn]: [PostStatus.FAILED, PostStatus.PUBLISHED] },
          },
        },
      );
      transitioned = affected > 0;
    } catch (e) {
      this.logger.error(
        `Failed to update post status: ${(e as Error).message}`,
      );
    }

    if (!transitioned) return;

    if (ctx.authError) {
      const connection =
        await this.socialConnections.findConnectedByGroupAndPlatform(
          ctx.groupId,
          ctx.platform,
        );
      if (connection) {
        await this.tokenRefresh.expire(connection, 'publish_auth_error');
      }
    }

    await this.notifyPublishFailed(ctx);
  }

  private async notifyPublishFailed(ctx: {
    postId: string;
    platform: string;
    groupId: string;
  }): Promise<void> {
    const group = await this.groupModel.findByPk(ctx.groupId, {
      attributes: ['organizationId'],
    });
    if (!group) return;

    const post = await this.postModel.findByPk(ctx.postId, {
      attributes: ['contentText'],
    });
    const preview = (post?.contentText ?? '').slice(0, 60);

    try {
      await this.notifications.send({
        orgId: group.organizationId,
        groupId: ctx.groupId,
        category: NotificationCategory.POST_FAILED,
        titleKey: 'post_failed.title',
        bodyKey: 'post_failed.body',
        bodyVars: { platform: this.platformName, preview },
        metadata: { postId: ctx.postId, platform: ctx.platform },
      });
    } catch (e) {
      this.logger.warn(
        `post_failed notification failed for ${ctx.postId}: ${(e as Error).message}`,
      );
    }
  }
}
