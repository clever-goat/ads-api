import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Post } from './post.model';
import { PostRevision } from './post-revision.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { PostsController } from './posts.controller';
import { PostsService } from './posts.service';
import { PromptBuilderService } from './prompt-builder.service';
import { AuthModule } from '../auth/auth.module';
import { AiModule } from '../ai/ai.module';
import { PublishingModule } from '../publishing/publishing.module';
import { AnalyticsModule } from '../analytics/analytics.module';

@Module({
  imports: [
    SequelizeModule.forFeature([Post, PostRevision, BrandIdentity, ContentPlan]),
    AuthModule,
    AiModule,
    PublishingModule,
    AnalyticsModule,
  ],
  controllers: [PostsController],
  providers: [PostsService, PromptBuilderService],
  exports: [PostsService, PromptBuilderService],
})
export class PostsModule {}
