import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { UsageEvent } from '../usage/usage-event.model';
import { PostRevision } from '../posts/post-revision.model';
import { AppLoggerModule } from '../app-logger/app-logger.module';
import { RetentionCleanupService } from './retention-cleanup.service';

@Module({
  imports: [
    SequelizeModule.forFeature([UsageEvent, PostRevision]),
    AppLoggerModule,
  ],
  providers: [RetentionCleanupService],
})
export class RetentionModule {}
