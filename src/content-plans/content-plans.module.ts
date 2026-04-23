import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { BullModule } from '@nestjs/bullmq';
import { ContentPlan } from './content-plan.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { Post } from '../posts/post.model';
import { PostRevision } from '../posts/post-revision.model';
import { Group } from '../groups/group.model';
import { ContentPlansController } from './content-plans.controller';
import { ContentPlansService } from './content-plans.service';
import { EditPreviewService } from './edit-preview.service';
import { PostCascadeService } from './post-cascade.service';
import { AuthModule } from '../auth/auth.module';
import { PlannedPostGeneratorService } from '../publishing/planned-post-generator.service';
import { CalendarPlannerService } from '../publishing/calendar-planner.service';
import { IntelligentSchedulerService } from '../publishing/intelligent-scheduler.service';
import { PlanCalendarWorker } from '../publishing/workers/plan-calendar-worker';
import { AiModule } from '../ai/ai.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MediaAssetsModule } from '../media-assets/media-assets.module';
import {
  QUEUE_PLAN_CALENDAR,
  DEFAULT_JOB_OPTIONS,
} from '../publishing/publishing.constants';

@Module({
  imports: [
    SequelizeModule.forFeature([
      ContentPlan,
      BrandIdentity,
      Post,
      PostRevision,
      Group,
    ]),
    BullModule.registerQueue({
      name: QUEUE_PLAN_CALENDAR,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    }),
    AuthModule,
    AiModule,
    NotificationsModule,
    MediaAssetsModule,
  ],
  controllers: [ContentPlansController],
  providers: [
    ContentPlansService,
    EditPreviewService,
    PostCascadeService,
    PlannedPostGeneratorService,
    CalendarPlannerService,
    IntelligentSchedulerService,
    PlanCalendarWorker,
  ],
  exports: [ContentPlansService, PostCascadeService, SequelizeModule],
})
export class ContentPlansModule {}
