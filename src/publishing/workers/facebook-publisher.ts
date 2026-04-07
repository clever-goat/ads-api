import { Processor } from '@nestjs/bullmq';
import { InjectModel } from '@nestjs/sequelize';
import { Post } from '../../posts/post.model';
import { AppLoggerService } from '../../app-logger/app-logger.service';
import { BasePlatformPublisher, type PublishResult } from '../base-platform-publisher';
import { QUEUE_FACEBOOK_PUBLISH } from '../publishing.constants';

/**
 * Facebook publish worker.
 * Uses Facebook Graph API: POST /{page-id}/feed
 */
@Processor(QUEUE_FACEBOOK_PUBLISH, { concurrency: 5 })
export class FacebookPublisher extends BasePlatformPublisher {
  protected readonly platformName = 'Facebook';

  constructor(
    @InjectModel(Post) postModel: typeof Post,
    appLogger: AppLoggerService,
  ) {
    super(postModel, appLogger);
  }

  async publishToPlatform(post: Post): Promise<PublishResult> {
    // TODO: Implement real Facebook Graph API call when social connections are ready
    // const response = await fetch(
    //   `https://graph.facebook.com/v19.0/${connection.platformAccountId}/feed`,
    //   {
    //     method: 'POST',
    //     headers: { 'Content-Type': 'application/json' },
    //     body: JSON.stringify({
    //       message: post.contentText,
    //       access_token: connection.accessToken,
    //     }),
    //   },
    // );
    // const data = await response.json();
    // if (!response.ok) throw new Error(`Facebook API error: ${data.error?.message}`);
    // return { platformPostId: data.id };

    this.logger.log(`[MOCK] Would publish to Facebook: "${post.contentText?.slice(0, 50)}..."`);
    return { platformPostId: `fb-mock-${Date.now()}` };
  }
}
