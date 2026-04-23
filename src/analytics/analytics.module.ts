import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { BullModule } from '@nestjs/bullmq';
import { Post } from '../posts/post.model';
import { PostMetric } from './post-metric.model';
import { Group } from '../groups/group.model';
import { GroupMember } from '../groups/group-member.model';
import { OrganizationMember } from '../organizations/organization-member.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { AppLoggerModule } from '../app-logger/app-logger.module';
import { SocialConnectionsModule } from '../social-connections/social-connections.module';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';
import { LearningService } from './learning.service';
import { FacebookInsightsService } from './facebook-insights.service';
import { MetricsCollectorService } from './metrics-collector.service';
import { MetricsCollectWorker } from './metrics-collect.worker';
import { OrgContextGuard } from '../auth/guards/org-context.guard';
import { GroupContextGuard } from '../auth/guards/group-context.guard';
import { QUEUE_COLLECT_METRICS } from './analytics.constants';

/**
 * Analytics: read endpoints for the frontend + worker-side metric collection.
 * Also houses the AI Learning Loop service used by the prompt builder.
 */
@Module({
  imports: [
    SequelizeModule.forFeature([
      Post,
      PostMetric,
      Group,
      GroupMember,
      OrganizationMember,
      BrandIdentity,
    ]),
    BullModule.registerQueue({ name: QUEUE_COLLECT_METRICS }),
    AppLoggerModule,
    SocialConnectionsModule,
  ],
  controllers: [AnalyticsController],
  providers: [
    AnalyticsService,
    LearningService,
    FacebookInsightsService,
    MetricsCollectorService,
    MetricsCollectWorker,
    OrgContextGuard,
    GroupContextGuard,
  ],
  // LearningService is exported so PostsModule can use it in prompt building.
  exports: [AnalyticsService, LearningService],
})
export class AnalyticsModule {}
