import { Injectable, Logger } from '@nestjs/common';

const GRAPH_API = 'https://graph.facebook.com/v22.0';

export interface FacebookPostInsights {
  impressions: number;
  reach: number;
  reactions: number;
  comments: number;
  shares: number;
  clicks: number;
  videoViews: number;
  raw: Record<string, unknown>;
}

interface FbInsightsResponse {
  data?: Array<{
    name: string;
    values: Array<{ value: number | Record<string, number> }>;
  }>;
  error?: { message: string; code: number };
}

interface FbPostResponse {
  id: string;
  likes?: { summary: { total_count: number } };
  comments?: { summary: { total_count: number } };
  shares?: { count: number };
  error?: { message: string };
}

/**
 * Fetches engagement data for a single Facebook Page post via the Graph API.
 * Two requests: one for insights (impressions/reach/clicks/video), one for the
 * post itself (likes/comments/shares summary counts).
 */
@Injectable()
export class FacebookInsightsService {
  private readonly logger = new Logger(FacebookInsightsService.name);

  async fetchPostInsights(
    platformPostId: string,
    accessToken: string,
  ): Promise<FacebookPostInsights> {
    const [insights, postSummary] = await Promise.all([
      this.fetchInsightsMetrics(platformPostId, accessToken),
      this.fetchPostSummary(platformPostId, accessToken),
    ]);

    const reactions = postSummary.likes ?? 0;
    const comments = postSummary.comments ?? 0;
    const shares = postSummary.shares ?? 0;

    return {
      impressions: insights.impressions,
      reach: insights.reach,
      reactions,
      comments,
      shares,
      clicks: insights.clicks,
      videoViews: insights.videoViews,
      raw: {
        insights: insights.raw,
        summary: postSummary.raw,
      },
    };
  }

  private async fetchInsightsMetrics(
    platformPostId: string,
    accessToken: string,
  ): Promise<{
    impressions: number;
    reach: number;
    clicks: number;
    videoViews: number;
    raw: Record<string, unknown>;
  }> {
    const metrics = [
      'post_impressions',
      'post_impressions_unique',
      'post_clicks',
      'post_video_views',
    ].join(',');

    const url = `${GRAPH_API}/${platformPostId}/insights?metric=${metrics}&access_token=${encodeURIComponent(accessToken)}`;
    const res = await fetch(url);
    const body = (await res.json()) as FbInsightsResponse;

    if (!res.ok || body.error) {
      throw new Error(
        `FB insights failed: ${body.error?.message ?? `HTTP ${res.status}`}`,
      );
    }

    const lookup = new Map<string, number>();
    for (const item of body.data ?? []) {
      const firstValue = item.values[0]?.value;
      if (typeof firstValue === 'number') {
        lookup.set(item.name, firstValue);
      }
    }

    return {
      impressions: lookup.get('post_impressions') ?? 0,
      reach: lookup.get('post_impressions_unique') ?? 0,
      clicks: lookup.get('post_clicks') ?? 0,
      videoViews: lookup.get('post_video_views') ?? 0,
      raw: body as unknown as Record<string, unknown>,
    };
  }

  private async fetchPostSummary(
    platformPostId: string,
    accessToken: string,
  ): Promise<{
    likes: number;
    comments: number;
    shares: number;
    raw: Record<string, unknown>;
  }> {
    const url = `${GRAPH_API}/${platformPostId}?fields=likes.summary(true),comments.summary(true),shares&access_token=${encodeURIComponent(accessToken)}`;
    const res = await fetch(url);
    const body = (await res.json()) as FbPostResponse;

    if (!res.ok || body.error) {
      throw new Error(
        `FB post summary failed: ${body.error?.message ?? `HTTP ${res.status}`}`,
      );
    }

    return {
      likes: body.likes?.summary.total_count ?? 0,
      comments: body.comments?.summary.total_count ?? 0,
      shares: body.shares?.count ?? 0,
      raw: body as unknown as Record<string, unknown>,
    };
  }
}
