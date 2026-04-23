import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  QUEUE_FACEBOOK_PUBLISH,
  QUEUE_LINKEDIN_PUBLISH,
  PLATFORM_TO_QUEUE,
} from './publishing.constants';
import type { PublishJobData } from './publish-job.interface';

/**
 * Routes posts to the correct platform-specific Bull queue.
 * Single entry point for all publish operations (manual, semi-auto, autopilot).
 */
@Injectable()
export class PublishDispatcher {
  private readonly logger = new Logger(PublishDispatcher.name);
  private readonly queues: Map<string, Queue>;

  constructor(
    @InjectQueue(QUEUE_FACEBOOK_PUBLISH) private readonly facebookQueue: Queue,
    @InjectQueue(QUEUE_LINKEDIN_PUBLISH) private readonly linkedinQueue: Queue,
  ) {
    this.queues = new Map([
      [QUEUE_FACEBOOK_PUBLISH, this.facebookQueue],
      [QUEUE_LINKEDIN_PUBLISH, this.linkedinQueue],
    ]);
  }

  /**
   * Dispatch a post to the correct platform queue for publishing.
   * @param postId - The post ID
   * @param groupId - The group/project ID
   * @param platform - Target platform (facebook, linkedin, etc.)
   * @param delay - Optional delay in ms (for scheduled posts)
   */
  async dispatch(
    postId: string,
    groupId: string,
    platform: string,
    delay?: number,
  ) {
    const queueName = PLATFORM_TO_QUEUE[platform];
    if (!queueName) {
      this.logger.warn(`No publish queue for platform: ${platform}`);
      return;
    }

    const queue = this.queues.get(queueName);
    if (!queue) {
      this.logger.warn(`Queue not registered: ${queueName}`);
      return;
    }

    const jobData: PublishJobData = { postId, groupId, platform };

    await queue.add('publish', jobData, {
      ...(delay ? { delay } : {}),
      jobId: `publish-${postId}-${platform}`, // prevent duplicate jobs for same post
    });

    this.logger.log(
      `Dispatched publish job for post ${postId} → ${queueName}${delay ? ` (delay: ${delay}ms)` : ''}`,
    );
  }
}
