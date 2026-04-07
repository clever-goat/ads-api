import { Logger } from '@nestjs/common';
import { WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectModel } from '@nestjs/sequelize';
import { Post, PostStatus } from '../posts/post.model';
import { AppLoggerService } from '../app-logger/app-logger.service';
import type { PublishJobData } from './publish-job.interface';

export interface PublishResult {
  platformPostId: string;
}

/**
 * Abstract base class for all platform publishers.
 * Handles the common flow: load post → publish → update status → log.
 * Subclasses only implement publishToPlatform().
 */
export abstract class BasePlatformPublisher extends WorkerHost {
  protected abstract readonly platformName: string;
  protected readonly logger = new Logger(this.constructor.name);

  constructor(
    @InjectModel(Post)
    protected readonly postModel: typeof Post,
    protected readonly appLogger: AppLoggerService,
  ) {
    super();
  }

  /**
   * Platform-specific API call — the only method subclasses need to implement.
   */
  abstract publishToPlatform(post: Post): Promise<PublishResult>;

  async process(job: Job<PublishJobData>): Promise<PublishResult> {
    const { postId, platform } = job.data;
    const startTime = Date.now();

    this.logger.log(
      `Publishing post ${postId} to ${platform} (attempt ${job.attemptsMade + 1}/${job.opts.attempts})`,
    );

    // 1. Load post
    const post = await this.postModel.findByPk(postId);
    if (!post) throw new Error(`Post ${postId} not found`);
    if (post.status === PostStatus.PUBLISHED) {
      this.logger.warn(`Post ${postId} already published, skipping`);
      return { platformPostId: 'already-published' };
    }

    // 2. TODO: Load social connection + verify token

    // 3. Platform-specific publish
    const result = await this.publishToPlatform(post);

    // 4. Update post status
    await post.update({
      status: PostStatus.PUBLISHED,
      publishedAt: new Date(),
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

    // 6. TODO: Send notification to user

    return result;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<PublishJobData>, error: Error) {
    const { postId, platform } = job.data;
    const isLastAttempt = job.attemptsMade >= (job.opts.attempts ?? 3);

    this.logger.error(
      `Failed to publish post ${postId} to ${platform} (attempt ${job.attemptsMade}/${job.opts.attempts}): ${error.message}`,
    );

    void this.appLogger.log({
      module: 'publisher',
      action: isLastAttempt ? 'publish_failed_final' : 'publish_failed_retry',
      level: 'error',
      data: { postId, platform, attempt: job.attemptsMade, error: error.message },
    });

    if (isLastAttempt) {
      this.postModel
        .update({ status: PostStatus.FAILED }, { where: { id: postId } })
        .catch((e) => this.logger.error(`Failed to update post status: ${e.message}`));

      // TODO: Send failure notification
    }
  }
}
