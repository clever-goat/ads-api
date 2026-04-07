import { Processor } from '@nestjs/bullmq';
import { InjectModel } from '@nestjs/sequelize';
import { Post } from '../../posts/post.model';
import { AppLoggerService } from '../../app-logger/app-logger.service';
import { BasePlatformPublisher, type PublishResult } from '../base-platform-publisher';
import { QUEUE_LINKEDIN_PUBLISH } from '../publishing.constants';

/**
 * LinkedIn publish worker.
 * Uses LinkedIn API: POST /rest/posts
 * Note: LinkedIn has no native API scheduling — we always publish immediately from the queue.
 */
@Processor(QUEUE_LINKEDIN_PUBLISH, { concurrency: 2 })
export class LinkedInPublisher extends BasePlatformPublisher {
  protected readonly platformName = 'LinkedIn';

  constructor(
    @InjectModel(Post) postModel: typeof Post,
    appLogger: AppLoggerService,
  ) {
    super(postModel, appLogger);
  }

  async publishToPlatform(post: Post): Promise<PublishResult> {
    // TODO: Implement real LinkedIn API call when social connections are ready
    // const response = await fetch('https://api.linkedin.com/rest/posts', {
    //   method: 'POST',
    //   headers: {
    //     'Authorization': `Bearer ${connection.accessToken}`,
    //     'Content-Type': 'application/json',
    //     'LinkedIn-Version': '202401',
    //     'X-Restli-Protocol-Version': '2.0.0',
    //   },
    //   body: JSON.stringify({
    //     author: `urn:li:organization:${connection.platformAccountId}`,
    //     commentary: post.contentText,
    //     visibility: 'PUBLIC',
    //     distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
    //     lifecycleState: 'PUBLISHED',
    //   }),
    // });
    // if (!response.ok) throw new Error(`LinkedIn API error: ${response.status}`);
    // const postId = response.headers.get('x-restli-id');
    // return { platformPostId: postId ?? 'unknown' };

    this.logger.log(`[MOCK] Would publish to LinkedIn: "${post.contentText?.slice(0, 50)}..."`);
    return { platformPostId: `li-mock-${Date.now()}` };
  }
}
