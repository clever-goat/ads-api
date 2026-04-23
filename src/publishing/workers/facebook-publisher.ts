import { Processor } from '@nestjs/bullmq';
import { InjectModel } from '@nestjs/sequelize';
import { Post } from '../../posts/post.model';
import { Group } from '../../groups/group.model';
import { AppLoggerService } from '../../app-logger/app-logger.service';
import { SocialConnectionsService } from '../../social-connections/social-connections.service';
import { PlatformAdapterRegistry } from '../../social-connections/platform-adapters/platform-adapter.registry';
import { TokenRefreshService } from '../../social-connections/token-refresh.service';
import { NotificationsService } from '../../notifications/notifications.service';
import {
  BasePlatformPublisher,
  type PublishContext,
  type PublishResult,
} from '../base-platform-publisher';
import { QUEUE_FACEBOOK_PUBLISH } from '../publishing.constants';

interface FacebookPostResponse {
  id: string;
}

/**
 * Facebook publish worker.
 * Posts to a Facebook Page via the Graph API: POST /{page-id}/feed
 */
@Processor(QUEUE_FACEBOOK_PUBLISH, { concurrency: 5 })
export class FacebookPublisher extends BasePlatformPublisher {
  protected readonly platformName = 'Facebook';

  constructor(
    @InjectModel(Post) postModel: typeof Post,
    @InjectModel(Group) groupModel: typeof Group,
    appLogger: AppLoggerService,
    socialConnections: SocialConnectionsService,
    adapterRegistry: PlatformAdapterRegistry,
    tokenRefresh: TokenRefreshService,
    notifications: NotificationsService,
  ) {
    super(
      postModel,
      groupModel,
      appLogger,
      socialConnections,
      adapterRegistry,
      tokenRefresh,
      notifications,
    );
  }

  async publishToPlatform(ctx: PublishContext): Promise<PublishResult> {
    const { post, accessToken, externalAccountId } = ctx;

    if (!post.contentText) {
      throw new Error(`Post ${post.id} has no content text`);
    }

    // If the post has a media asset, use the /photos endpoint (image post).
    // Otherwise use /feed (text-only post).
    const hasImage = post.mediaAssetId && post.mediaAsset?.url;
    const endpoint = hasImage ? 'photos' : 'feed';

    const requestBody: Record<string, string> = {
      message: post.contentText,
      access_token: accessToken,
    };
    if (hasImage) {
      requestBody.url = post.mediaAsset!.url;
    }

    const response = await fetch(
      `https://graph.facebook.com/v22.0/${externalAccountId}/${endpoint}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      },
    );

    const responseBody = (await response.json()) as Record<string, unknown>;

    if (!response.ok) {
      const fbError = responseBody?.error as
        | Record<string, unknown>
        | undefined;
      const errorMsg =
        (fbError?.message as string | undefined) ?? `HTTP ${response.status}`;
      const errorCode = fbError?.code as number | undefined;

      // Non-retryable errors: invalid token, no permission, content banned
      const nonRetryableCodes = new Set([190, 200, 10, 803]);
      if (errorCode && nonRetryableCodes.has(errorCode)) {
        // Mark as permanent failure — BullMQ won't retry
        const err = new Error(
          `Facebook API error (non-retryable): ${errorMsg}`,
        );
        (err as Error & { nonRetryable: boolean }).nonRetryable = true;
        throw err;
      }

      throw new Error(`Facebook API error: ${errorMsg}`);
    }

    const fbPostId = (responseBody as unknown as FacebookPostResponse).id;
    this.logger.log(
      `Published to Facebook Page ${externalAccountId}: post ID ${fbPostId}`,
    );

    return { platformPostId: fbPostId };
  }
}
