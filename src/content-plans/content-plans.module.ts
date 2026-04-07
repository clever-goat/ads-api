import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { BullModule } from '@nestjs/bullmq';
import { ContentPlan } from './content-plan.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { Post } from '../posts/post.model';
import { Group } from '../groups/group.model';
import { ContentPlansController } from './content-plans.controller';
import { ContentPlansService } from './content-plans.service';
import { AuthModule } from '../auth/auth.module';
import { PlannedPostGeneratorService } from '../publishing/planned-post-generator.service';
import { CalendarPlannerService } from '../publishing/calendar-planner.service';
import { PlanCalendarWorker } from '../publishing/workers/plan-calendar-worker';
import { AiModule } from '../ai/ai.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_PLAN_CALENDAR, DEFAULT_JOB_OPTIONS } from '../publishing/publishing.constants';

@Module({
  imports: [
    SequelizeModule.forFeature([ContentPlan, BrandIdentity, Post, Group]),
    BullModule.registerQueue({ name: QUEUE_PLAN_CALENDAR, defaultJobOptions: DEFAULT_JOB_OPTIONS }),
    AuthModule,
    AiModule,
    NotificationsModule,
  ],
  controllers: [ContentPlansController],
  providers: [ContentPlansService, PlannedPostGeneratorService, CalendarPlannerService, PlanCalendarWorker],
  exports: [ContentPlansService, SequelizeModule],
})
export class ContentPlansModule {}
