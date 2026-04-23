import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/sequelize';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Op } from 'sequelize';
import { differenceInHours, subDays } from 'date-fns';
import { Post, PostStatus, Platform } from '../posts/post.model';
import { PostMetric } from './post-metric.model';
import {
  QUEUE_COLLECT_METRICS,
  METRIC_COLLECTION_WINDOWS_HOURS,
  METRIC_COLLECTION_GRACE_HOURS,
  METRIC_COLLECTION_MAX_AGE_DAYS,
} from './analytics.constants';

export interface CollectMetricsJobData {
  postId: string;
  platform: string;
  platformPostId: string;
  groupId: string;
}

/**
 * Cron: every 30 min scans published posts and schedules metric-collection
 * jobs for those that are due a poll (1h / 6h / 24h / 7d / 30d after publish).
 * Facebook Graph Insights have ~1h propagation, so scheduling one cadence into
 * the queue is cheaper than re-polling every post every hour.
 */
@Injectable()
export class MetricsCollectorService {
  private readonly logger = new Logger(MetricsCollectorService.name);

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(PostMetric) private readonly metricModel: typeof PostMetric,
    @InjectQueue(QUEUE_COLLECT_METRICS) private readonly queue: Queue,
  ) {}

  @Cron(CronExpression.EVERY_30_MINUTES, { name: 'metrics-collector' })
  async scheduleCollections(): Promise<void> {
    const cutoff = subDays(new Date(), METRIC_COLLECTION_MAX_AGE_DAYS);

    // Only poll posts we can actually query — must have been published with a
    // platformPostId recorded. Currently that's Facebook only (LinkedIn mock).
    const posts = await this.postModel.findAll({
      where: {
        status: PostStatus.PUBLISHED,
        platform: Platform.FACEBOOK,
        publishedAt: { [Op.gte]: cutoff, [Op.not]: null },
        platformPostId: { [Op.not]: null },
      },
      attributes: ['id', 'platform', 'platformPostId', 'groupId', 'publishedAt'],
    });

    if (posts.length === 0) return;

    let queued = 0;
    for (const post of posts) {
      if (!post.publishedAt || !post.platformPostId) continue;

      const ageHours = differenceInHours(new Date(), post.publishedAt);
      if (!this.isDueForCollection(post.id, ageHours)) continue;

      const dueKey = this.dueKey(ageHours);
      if (!dueKey) continue;

      // Dedupe: if we've already polled within the current window, skip.
      const alreadyCollected = await this.alreadyCollectedInWindow(
        post.id,
        dueKey,
        ageHours,
      );
      if (alreadyCollected) continue;

      await this.queue.add(
        'collect',
        {
          postId: post.id,
          platform: post.platform,
          platformPostId: post.platformPostId,
          groupId: post.groupId,
        } satisfies CollectMetricsJobData,
        { jobId: `metrics-${post.id}-${dueKey}` },
      );
      queued++;
    }

    if (queued > 0) {
      this.logger.log(`Scheduled ${queued} metric-collection job(s)`);
    }
  }

  /** True if the post's age is within grace of any configured window. */
  private isDueForCollection(_postId: string, ageHours: number): boolean {
    return METRIC_COLLECTION_WINDOWS_HOURS.some(
      (win) => Math.abs(ageHours - win) <= METRIC_COLLECTION_GRACE_HOURS,
    );
  }

  /** Window bucket key (e.g. "1h", "24h") for dedupe. */
  private dueKey(ageHours: number): string | null {
    const match = METRIC_COLLECTION_WINDOWS_HOURS.find(
      (win) => Math.abs(ageHours - win) <= METRIC_COLLECTION_GRACE_HOURS,
    );
    return match !== undefined ? `${match}h` : null;
  }

  private async alreadyCollectedInWindow(
    postId: string,
    _dueKey: string,
    ageHours: number,
  ): Promise<boolean> {
    const latest = await this.metricModel.findOne({
      where: { postId },
      order: [['collectedAt', 'DESC']],
      attributes: ['collectedAt'],
    });
    if (!latest) return false;

    const lastAgeHours = differenceInHours(new Date(), latest.collectedAt);
    // If the last collection was within the grace window of the current target,
    // treat this as the same poll and skip.
    return ageHours - lastAgeHours < METRIC_COLLECTION_GRACE_HOURS * 2;
  }
}
