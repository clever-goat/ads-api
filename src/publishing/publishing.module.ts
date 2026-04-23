import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { SequelizeModule } from '@nestjs/sequelize';
import { Post } from '../posts/post.model';
import { PostRevision } from '../posts/post-revision.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { MediaAsset } from '../media-assets/media-asset.model';
import { AiModule } from '../ai/ai.module';
import { SocialConnectionsModule } from '../social-connections/social-connections.module';
import { MediaAssetsModule } from '../media-assets/media-assets.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { Group } from '../groups/group.model';
import { PromptBuilderService } from '../posts/prompt-builder.service';
import {
  QUEUE_GENERATE_POST,
  QUEUE_FACEBOOK_PUBLISH,
  QUEUE_LINKEDIN_PUBLISH,
  DEFAULT_JOB_OPTIONS,
} from './publishing.constants';
import { PublishDispatcher } from './publish-dispatcher.service';
import { FacebookPublisher } from './workers/facebook-publisher';
import { LinkedInPublisher } from './workers/linkedin-publisher';
import { GeneratePostWorker } from './workers/generate-post-worker';
import { PublishScheduler } from './publish-scheduler.service';
import { BatchGeneratorService } from './batch-generator.service';
import { PlannedPostGeneratorService } from './planned-post-generator.service';
import { CalendarPlannerService } from './calendar-planner.service';
import { IntelligentSchedulerService } from './intelligent-scheduler.service';

@Module({
  imports: [
    SequelizeModule.forFeature([
      Post,
      PostRevision,
      BrandIdentity,
      ContentPlan,
      MediaAsset,
      Group,
    ]),
    AiModule,
    SocialConnectionsModule,
    MediaAssetsModule,
    AnalyticsModule,
    NotificationsModule,
    BullModule.registerQueue(
      { name: QUEUE_GENERATE_POST, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: QUEUE_FACEBOOK_PUBLISH, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: QUEUE_LINKEDIN_PUBLISH, defaultJobOptions: DEFAULT_JOB_OPTIONS },
    ),
  ],
  providers: [
    PromptBuilderService,
    PublishDispatcher,
    BatchGeneratorService,
    PublishScheduler,
    FacebookPublisher,
    LinkedInPublisher,
    GeneratePostWorker,
    PlannedPostGeneratorService,
    CalendarPlannerService,
    IntelligentSchedulerService,
  ],
  exports: [
    PublishDispatcher,
    PlannedPostGeneratorService,
    CalendarPlannerService,
    IntelligentSchedulerService,
  ],
})
export class PublishingModule {}
