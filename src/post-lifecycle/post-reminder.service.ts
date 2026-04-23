import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { Post, PostStatus } from '../posts/post.model';
import { Group } from '../groups/group.model';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationCategory } from '../notifications/notification.model';
import { AppLoggerService } from '../app-logger/app-logger.service';

/**
 * Don't nudge the user about a post that just landed in `needs_review` — the
 * GeneratePostWorker already fired a per-post notification when the post was
 * created. This buffer prevents double-notifying when the cron fires shortly
 * after a fresh batch of autopilot/semi-auto posts.
 */
const MIN_POST_AGE_HOURS = 6;

/**
 * Daily summary cron: "you have N posts waiting for approval". Complements
 * the per-post `POST_NEEDS_REVIEW` notification fired by the GeneratePostWorker
 * on creation — this nudge catches users who ignored or missed the individual
 * ones.
 *
 * Idempotency is not enforced in code: the cron runs exactly once per day
 * (07:00 UTC = 09:00 Budapest — morning reminder), which is the dedup window.
 * Users who do not want daily reminders can disable the `post_needs_review`
 * category in their notification preferences.
 */
@Injectable()
export class PostReminderService {
  private readonly logger = new Logger(PostReminderService.name);

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(Group) private readonly groupModel: typeof Group,
    private readonly notifications: NotificationsService,
    private readonly appLogger: AppLoggerService,
  ) {}

  /** 07:00 UTC every day — 09:00 Budapest, start-of-workday nudge. */
  @Cron('0 7 * * *', { name: 'post-needs-review-reminder', timeZone: 'UTC' })
  async handleReminder(): Promise<void> {
    // Several modules that import PostsModule (and transitively this module)
    // are loaded by both AppModule and WorkerModule. Without a guard the cron
    // would fire in both processes and send duplicate summary notifications
    // for every group.
    if (process.env.APP_ROLE !== 'worker') return;

    const ageCutoff = new Date(
      Date.now() - MIN_POST_AGE_HOURS * 60 * 60 * 1000,
    );

    // Fetch minimal columns — we only need groupId + updatedAt to build the
    // summary. The notification body uses count + oldest age, not the content.
    const rows = await this.postModel.findAll({
      where: {
        status: PostStatus.NEEDS_REVIEW,
        updatedAt: { [Op.lt]: ageCutoff },
      },
      attributes: ['groupId', 'updatedAt'],
      raw: true,
    });

    if (rows.length === 0) {
      this.logger.debug('No needs_review posts old enough for reminder');
      return;
    }

    // Aggregate in memory — one row per group, with count and oldest timestamp.
    const byGroup = new Map<string, { count: number; oldest: Date }>();
    for (const row of rows) {
      const existing = byGroup.get(row.groupId);
      if (!existing) {
        byGroup.set(row.groupId, { count: 1, oldest: row.updatedAt });
        continue;
      }
      existing.count += 1;
      if (row.updatedAt < existing.oldest) existing.oldest = row.updatedAt;
    }

    this.logger.log(
      `Sending needs_review reminders to ${byGroup.size} group(s) (${rows.length} total posts)`,
    );

    let sent = 0;
    const now = Date.now();

    for (const [groupId, info] of byGroup) {
      const group = await this.groupModel.findByPk(groupId, {
        attributes: ['id', 'organizationId'],
      });
      if (!group) {
        this.logger.warn(
          `Group ${groupId} not found while building reminder — skipping`,
        );
        continue;
      }

      const oldestHours = Math.max(
        1,
        Math.round((now - info.oldest.getTime()) / (60 * 60 * 1000)),
      );

      try {
        await this.notifications.send({
          orgId: group.organizationId,
          groupId,
          category: NotificationCategory.POST_NEEDS_REVIEW,
          titleKey: 'post_needs_review_reminder.title',
          bodyKey: 'post_needs_review_reminder.body',
          titleVars: { count: String(info.count) },
          bodyVars: {
            count: String(info.count),
            oldestHours: String(oldestHours),
          },
          metadata: { kind: 'reminder', count: info.count, oldestHours },
        });
        sent++;
      } catch (err) {
        this.logger.warn(
          `Reminder notification failed for group ${groupId}: ${(err as Error).message}`,
        );
      }
    }

    void this.appLogger.log({
      module: 'post-lifecycle',
      action: 'reminder_done',
      data: { groupsNotified: sent, totalPosts: rows.length },
    });
  }
}
