import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { InjectConnection } from '@nestjs/sequelize';
import { Op, QueryTypes, Sequelize } from 'sequelize';
import { subDays } from 'date-fns';
import { Post, PostStatus } from '../posts/post.model';
import { PostMetric } from './post-metric.model';

export interface PostWithMetrics {
  post: Post;
  metrics: PostMetric | null;
}

export interface OverviewSummary {
  totalPosts: number;
  totalImpressions: number;
  totalReach: number;
  totalEngagements: number;
  averageEngagementRate: number | null;
}

export interface EngagementByDay {
  date: string;
  impressions: number;
  reach: number;
  engagements: number;
}

/**
 * Read-side analytics — aggregations for the frontend dashboard. Writes happen
 * in MetricsCollectWorker; nothing in this service mutates data.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(PostMetric) private readonly metricModel: typeof PostMetric,
    @InjectConnection() private readonly sequelize: Sequelize,
  ) {}

  /** Top-level KPI snapshot for the last N days. */
  async getOverview(groupId: string, days = 30): Promise<OverviewSummary> {
    const since = subDays(new Date(), days);

    // For each published post, take the newest metric row (DISTINCT ON).
    // This way in-progress posts (no metric yet) don't count as zeros, and
    // historical posts get their latest snapshot.
    const rows = await this.sequelize.query<{
      total_posts: number;
      total_impressions: number;
      total_reach: number;
      total_reactions: number;
      total_comments: number;
      total_shares: number;
      total_clicks: number;
      avg_engagement: string | null;
    }>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (pm.post_id)
          pm.post_id, pm.impressions, pm.reach, pm.reactions,
          pm.comments, pm.shares, pm.clicks, pm.engagement_rate
        FROM post_metrics pm
        JOIN posts p ON p.id = pm.post_id
        WHERE p.group_id = :groupId
          AND p.status = 'published'
          AND p.published_at >= :since
          AND pm.error IS NULL
        ORDER BY pm.post_id, pm.collected_at DESC
      )
      SELECT
        COUNT(*)::int AS total_posts,
        COALESCE(SUM(impressions), 0)::int AS total_impressions,
        COALESCE(SUM(reach), 0)::int AS total_reach,
        COALESCE(SUM(reactions), 0)::int AS total_reactions,
        COALESCE(SUM(comments), 0)::int AS total_comments,
        COALESCE(SUM(shares), 0)::int AS total_shares,
        COALESCE(SUM(clicks), 0)::int AS total_clicks,
        AVG(engagement_rate) AS avg_engagement
      FROM latest
      `,
      {
        replacements: { groupId, since },
        type: QueryTypes.SELECT,
      },
    );

    const r = rows[0];
    return {
      totalPosts: r?.total_posts ?? 0,
      totalImpressions: r?.total_impressions ?? 0,
      totalReach: r?.total_reach ?? 0,
      totalEngagements:
        (r?.total_reactions ?? 0) +
        (r?.total_comments ?? 0) +
        (r?.total_shares ?? 0) +
        (r?.total_clicks ?? 0),
      averageEngagementRate: r?.avg_engagement != null ? Number(r.avg_engagement) : null,
    };
  }

  /** Daily aggregate for charts — last N days. */
  async getEngagementByDay(
    groupId: string,
    days = 30,
  ): Promise<EngagementByDay[]> {
    const since = subDays(new Date(), days);

    const rows = await this.sequelize.query<{
      date: string;
      impressions: number;
      reach: number;
      engagements: number;
    }>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (pm.post_id)
          pm.post_id, pm.impressions, pm.reach,
          (pm.reactions + pm.comments + pm.shares + pm.clicks) AS engagements,
          p.published_at
        FROM post_metrics pm
        JOIN posts p ON p.id = pm.post_id
        WHERE p.group_id = :groupId
          AND p.status = 'published'
          AND p.published_at >= :since
          AND pm.error IS NULL
        ORDER BY pm.post_id, pm.collected_at DESC
      )
      SELECT
        TO_CHAR(DATE_TRUNC('day', published_at), 'YYYY-MM-DD') AS date,
        SUM(impressions)::int AS impressions,
        SUM(reach)::int AS reach,
        SUM(engagements)::int AS engagements
      FROM latest
      GROUP BY DATE_TRUNC('day', published_at)
      ORDER BY DATE_TRUNC('day', published_at) ASC
      `,
      { replacements: { groupId, since }, type: QueryTypes.SELECT },
    );

    return rows;
  }

  /** Best-performing posts by engagement rate (ties broken by impressions). */
  async getTopPosts(
    groupId: string,
    limit = 5,
    days = 30,
  ): Promise<PostWithMetrics[]> {
    const since = subDays(new Date(), days);

    const posts = await this.postModel.findAll({
      where: {
        groupId,
        status: PostStatus.PUBLISHED,
        publishedAt: { [Op.gte]: since },
      },
      order: [['publishedAt', 'DESC']],
      limit: 50,
    });

    const result = await Promise.all(
      posts.map(async (post) => ({
        post,
        metrics: await this.metricModel.findOne({
          where: { postId: post.id, error: { [Op.is]: null } },
          order: [['collectedAt', 'DESC']],
        }),
      })),
    );

    return result
      .filter((r) => r.metrics)
      .sort((a, b) => {
        const ea = Number(a.metrics?.engagementRate ?? 0);
        const eb = Number(b.metrics?.engagementRate ?? 0);
        if (eb !== ea) return eb - ea;
        return (b.metrics?.impressions ?? 0) - (a.metrics?.impressions ?? 0);
      })
      .slice(0, limit);
  }

  /** Latest metric snapshot + growth history for a single post. */
  async getPostAnalytics(
    postId: string,
    groupId: string,
  ): Promise<{
    post: Post;
    latest: PostMetric | null;
    history: PostMetric[];
  } | null> {
    const post = await this.postModel.findOne({ where: { id: postId, groupId } });
    if (!post) return null;

    const history = await this.metricModel.findAll({
      where: { postId, error: { [Op.is]: null } },
      order: [['collectedAt', 'ASC']],
    });

    return {
      post,
      latest: history[history.length - 1] ?? null,
      history,
    };
  }
}
