import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Post } from '../posts/post.model';
import { PostRevision } from '../posts/post-revision.model';
import { Group } from '../groups/group.model';
import { AppLoggerModule } from '../app-logger/app-logger.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PostReminderService } from './post-reminder.service';
import { PostExpireService } from './post-expire.service';

/**
 * Worker-only lifecycle crons for posts sitting in `needs_review`:
 * - PostReminderService: daily morning summary notification.
 * - PostExpireService: cancels posts past the TTL.
 *
 * Registered in WorkerModule only (not AppModule) — the services guard
 * internally via APP_ROLE, but keeping them out of the API process
 * avoids spinning up the cron timers at all on the HTTP side.
 */
@Module({
  imports: [
    SequelizeModule.forFeature([Post, PostRevision, Group]),
    AppLoggerModule,
    NotificationsModule,
  ],
  providers: [PostReminderService, PostExpireService],
})
export class PostLifecycleModule {}
