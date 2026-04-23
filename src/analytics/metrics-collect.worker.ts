import { Logger } from '@nestjs/common';
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectModel } from '@nestjs/sequelize';
import { PostMetric } from './post-metric.model';
import { SocialConnectionsService } from '../social-connections/social-connections.service';
import { FacebookInsightsService } from './facebook-insights.service';
import { AppLoggerService } from '../app-logger/app-logger.service';
import { QUEUE_COLLECT_METRICS } from './analytics.constants';
import type { CollectMetricsJobData } from './metrics-collector.service';

@Processor(QUEUE_COLLECT_METRICS, { concurrency: 3 })
export class MetricsCollectWorker extends WorkerHost {
  private readonly logger = new Logger(MetricsCollectWorker.name);

  constructor(
    @InjectModel(PostMetric) private readonly metricModel: typeof PostMetric,
    private readonly socialConnections: SocialConnectionsService,
    private readonly fbInsights: FacebookInsightsService,
    private readonly appLogger: AppLoggerService,
  ) {
    super();
  }

  async process(job: Job<CollectMetricsJobData>) {
    const { postId, platform, platformPostId, groupId } = job.data;

    if (platform !== 'facebook') {
      // LinkedIn insights later — for now the mock publisher never sets
      // platformPostId anyway, so no jobs are scheduled for it.
      this.logger.warn(`Skipping ${platform} — insights not implemented`);
      return { skipped: true };
    }

    const connection =
      await this.socialConnections.findConnectedByGroupAndPlatform(
        groupId,
        platform,
      );
    if (!connection) {
      throw new Error(`No connected ${platform} for group ${groupId}`);
    }

    const { accessToken } = await this.socialConnections.findWithTokens(
      connection.id,
    );
    if (!accessToken) throw new Error(`No access token for connection ${connection.id}`);

    const start = Date.now();
    try {
      const insights = await this.fbInsights.fetchPostInsights(
        platformPostId,
        accessToken,
      );
      const engagementRate = this.calculateEngagementRate(insights);

      await this.metricModel.create({
        postId,
        platform,
        impressions: insights.impressions,
        reach: insights.reach,
        reactions: insights.reactions,
        comments: insights.comments,
        shares: insights.shares,
        clicks: insights.clicks,
        videoViews: insights.videoViews,
        engagementRate,
        raw: insights.raw,
      });

      void this.appLogger.log({
        module: 'analytics',
        action: 'metrics_collected',
        durationMs: Date.now() - start,
        data: {
          postId,
          platform,
          impressions: insights.impressions,
          engagementRate,
        },
      });
    } catch (err) {
      // Persist the failure so we have a record (and so the dedupe window ticks)
      // instead of silently retrying forever.
      await this.metricModel.create({
        postId,
        platform,
        error: (err as Error).message,
      });
      throw err;
    }

    return { postId };
  }

  /**
   * engagement_rate = (reactions + comments + shares + clicks) / impressions × 100.
   * Returns null if we don't have impressions yet (brand new post).
   */
  private calculateEngagementRate(m: {
    impressions: number;
    reactions: number;
    comments: number;
    shares: number;
    clicks: number;
  }): number | null {
    if (!m.impressions) return null;
    const engaged = m.reactions + m.comments + m.shares + m.clicks;
    return Math.round((engaged / m.impressions) * 1000) / 10;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<CollectMetricsJobData>, error: Error) {
    this.logger.error(
      `Metrics collect failed for post ${job.data.postId}: ${error.message}`,
    );
  }
}
