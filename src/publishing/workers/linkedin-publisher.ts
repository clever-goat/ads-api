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

  // eslint-disable-next-line @typescript-eslint/require-await
  async publishToPlatform(ctx: PublishContext): Promise<PublishResult> {
    // TODO: Implement real LinkedIn API call when LinkedIn OAuth is ready
    this.logger.log(
      `[MOCK] Would publish to LinkedIn: "${ctx.post.contentText?.slice(0, 50)}..."`,
    );
    return { platformPostId: `li-mock-${Date.now()}` };
  }
}
