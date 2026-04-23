import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/sequelize';
import { Op, QueryTypes, Sequelize } from 'sequelize';
import { subDays } from 'date-fns';
import { Post, PostStatus } from '../posts/post.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import {
  LEARNING_ACTIVE_THRESHOLD,
  LEARNING_PRELIMINARY_THRESHOLD,
  LEARNING_RULES_THRESHOLD,
  LEARNING_EXAMPLE_COUNT,
  LEARNING_LOOKBACK_DAYS,
} from './learning.constants';

export interface LearningExample {
  postId: string;
  platform: string;
  contentText: string;
  publishedAt: string;
  engagementRate: number;
  impressions: number;
}

export interface LearningState {
  enabled: boolean;
  /** Count of posts published with at least one metric snapshot (no errors). */
  postsWithMetrics: number;
  /** Phase names — UI uses this to pick the right copy. */
  phase: 'disabled' | 'collecting' | 'preliminary' | 'active' | 'rules';
  thresholds: {
    preliminary: number;
    active: number;
    rules: number;
  };
  /** Top posts currently in use (or would-be-in-use). */
  examples: LearningExample[];
}

/**
 * Read-side learner: picks the top-performing posts for a project and exposes
 * the current state of the loop. Prompt injection happens elsewhere — this
 * service is a pure query.
 */
@Injectable()
export class LearningService {
  private readonly logger = new Logger(LearningService.name);

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(BrandIdentity)
    private readonly brandIdentityModel: typeof BrandIdentity,
    @InjectConnection() private readonly sequelize: Sequelize,
  ) {}

  async getState(groupId: string, platform?: string): Promise<LearningState> {
    const brandIdentity = await this.brandIdentityModel.findOne({
      where: { groupId, isDefault: true },
      attributes: ['learningEnabled'],
    });
    const enabled = brandIdentity?.learningEnabled ?? true;

    const postsWithMetrics = await this.countLearningCandidates(groupId, platform);
    const examples = await this.getTopExamples(groupId, platform);

    const phase = this.resolvePhase(enabled, postsWithMetrics);

    return {
      enabled,
      postsWithMetrics,
      phase,
      thresholds: {
        preliminary: LEARNING_PRELIMINARY_THRESHOLD,
        active: LEARNING_ACTIVE_THRESHOLD,
        rules: LEARNING_RULES_THRESHOLD,
      },
      examples,
    };
  }

  /**
   * The callable the prompt builder uses — returns an empty array unless the
   * loop is in `active` or `rules` phase AND the user hasn't disabled it.
   */
  async getExamplesForGeneration(
    groupId: string,
    platform: string,
  ): Promise<LearningExample[]> {
    const state = await this.getState(groupId, platform);
    if (state.phase === 'active' || state.phase === 'rules') {
      return state.examples;
    }
    return [];
  }

  private resolvePhase(
    enabled: boolean,
    postsWithMetrics: number,
  ): LearningState['phase'] {
    if (!enabled) return 'disabled';
    if (postsWithMetrics < LEARNING_PRELIMINARY_THRESHOLD) return 'collecting';
    if (postsWithMetrics < LEARNING_ACTIVE_THRESHOLD) return 'preliminary';
    if (postsWithMetrics < LEARNING_RULES_THRESHOLD) return 'active';
    return 'rules';
  }

  private async countLearningCandidates(
    groupId: string,
    platform?: string,
  ): Promise<number> {
    const since = subDays(new Date(), LEARNING_LOOKBACK_DAYS);
    const rows = await this.sequelize.query<{ count: number }>(
      `
      SELECT COUNT(DISTINCT p.id)::int AS count
      FROM posts p
      WHERE p.group_id = :groupId
        AND p.status = 'published'
        AND p.published_at >= :since
        AND p.excluded_from_learning = FALSE
        AND EXISTS (
          SELECT 1 FROM post_metrics pm
          WHERE pm.post_id = p.id AND pm.error IS NULL
        )
        ${platform ? 'AND p.platform = :platform' : ''}
      `,
      {
        replacements: { groupId, since, platform },
        type: QueryTypes.SELECT,
      },
    );
    return rows[0]?.count ?? 0;
  }

  async getTopExamples(
    groupId: string,
    platform?: string,
    limit = LEARNING_EXAMPLE_COUNT,
  ): Promise<LearningExample[]> {
    const since = subDays(new Date(), LEARNING_LOOKBACK_DAYS);

    // DISTINCT ON (post_id) with ORDER BY post_id, collected_at DESC gives us
    // the latest snapshot per post, then we re-order by engagement.
    const rows = await this.sequelize.query<{
      post_id: string;
      platform: string;
      content_text: string | null;
      published_at: Date;
      engagement_rate: string | null;
      impressions: number;
    }>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (pm.post_id)
          pm.post_id, pm.engagement_rate, pm.impressions
        FROM post_metrics pm
        WHERE pm.error IS NULL
        ORDER BY pm.post_id, pm.collected_at DESC
      )
      SELECT
        p.id AS post_id,
        p.platform,
        p.content_text,
        p.published_at,
        l.engagement_rate,
        l.impressions
      FROM posts p
      JOIN latest l ON l.post_id = p.id
      WHERE p.group_id = :groupId
        AND p.status = 'published'
        AND p.published_at >= :since
        AND p.excluded_from_learning = FALSE
        AND p.content_text IS NOT NULL
        ${platform ? 'AND p.platform = :platform' : ''}
      ORDER BY l.engagement_rate DESC NULLS LAST, l.impressions DESC
      LIMIT :limit
      `,
      {
        replacements: { groupId, since, platform, limit },
        type: QueryTypes.SELECT,
      },
    );

    return rows.map((r) => ({
      postId: r.post_id,
      platform: r.platform,
      contentText: r.content_text ?? '',
      publishedAt: r.published_at.toISOString(),
      engagementRate: Number(r.engagement_rate ?? 0),
      impressions: r.impressions,
    }));
  }

  async setPostExcluded(
    postId: string,
    groupId: string,
    excluded: boolean,
  ): Promise<void> {
    await this.postModel.update(
      { excludedFromLearning: excluded },
      { where: { id: postId, groupId } },
    );
  }
}
