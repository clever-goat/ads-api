import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { AiService } from '../ai/ai.service';
import {
  ContentPlan,
  ContentPlanGoal,
} from '../content-plans/content-plan.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';

export interface TopicPlan {
  topic: string;
  angle: string;
}

interface AiTopicResponse {
  posts: TopicPlan[];
}

/**
 * AI-based content planning service (Calendar Intelligence).
 * Returns topic + angle pairs — the caller handles date/time assignment.
 */
@Injectable()
export class CalendarPlannerService {
  private readonly logger = new Logger(CalendarPlannerService.name);

  constructor(
    private readonly aiService: AiService,
    @InjectModel(BrandIdentity)
    private readonly brandIdentityModel: typeof BrandIdentity,
  ) {}

  async plan(contentPlan: ContentPlan, count: number): Promise<TopicPlan[]> {
    if (count <= 0) return [];

    const brandIdentity = await this.brandIdentityModel.findByPk(
      contentPlan.brandIdentityId,
    );
    if (!brandIdentity) {
      this.logger.warn(
        `BrandIdentity ${contentPlan.brandIdentityId} not found`,
      );
      return [];
    }

    const systemPrompt = this.buildSystemPrompt();
    const userPrompt = this.buildUserPrompt(contentPlan, brandIdentity, count);

    const result = await this.aiService.generateStructuredJson<AiTopicResponse>(
      systemPrompt,
      userPrompt,
      { groupId: contentPlan.groupId },
    );

    if (!result?.posts || !Array.isArray(result.posts)) {
      this.logger.warn('AI calendar planning returned invalid response');
      return [];
    }

    const validated = result.posts
      .filter((e) => e.topic && e.angle)
      .slice(0, count);

    const reordered = this.deClusterTopics(validated);

    this.logger.log(
      `Calendar Intelligence planned ${reordered.length}/${count} topics for plan ${contentPlan.id}`,
    );
    return reordered;
  }

  /**
   * Reorder topics to avoid clustering (same topic on adjacent positions).
   * Uses a greedy algorithm: at each position pick a topic that differs from the previous one.
   * If no alternative exists (e.g. only one topic), accepts the repetition.
   */
  private deClusterTopics(topics: TopicPlan[]): TopicPlan[] {
    if (topics.length <= 1) return topics;

    const remaining = [...topics];
    const result: TopicPlan[] = [];
    let lastTopic: string | null = null;

    while (remaining.length > 0) {
      // Find the first topic that's different from the previous one
      let pickIndex = remaining.findIndex((t) => t.topic !== lastTopic);
      // If everything left is the same topic, just pick the first
      if (pickIndex === -1) pickIndex = 0;

      const picked = remaining.splice(pickIndex, 1)[0];
      result.push(picked);
      lastTopic = picked.topic;
    }

    return result;
  }

  private buildSystemPrompt(): string {
    return `You are a social media content strategist AI. Your task: plan topic-angle pairs for a campaign.

RULES:
- Respond with VALID JSON ONLY, in the exact structure specified
- Distribute topics proportionally based on the provided topic list and weights
- Avoid excluded topics
- Never repeat the same angle — every angle must be unique
- The angle MUST always be a declarative statement, NEVER include questions or question marks
- Provide varied, creative angles
- TOPIC CLUSTERING BAN: do not place two consecutive items about the same topic. A topic can only repeat if there are at least 2 other topics between occurrences (e.g. T1, T2, T3, T1 is acceptable, but T1, T1 or T1, T2, T1 is NOT)
- Keep the brand's tone, audience, and style in mind
- If performance data is available, prefer topics that have performed well
- The "topic" and "angle" fields in the response MUST BE WRITTEN IN HUNGARIAN (the brand operates on the Hungarian market and the audience speaks Hungarian)
- Return EXACTLY the requested number of items

RESPONSE FORMAT:
{
  "posts": [
    {
      "topic": "Topic name in Hungarian",
      "angle": "Concrete angle/hook in Hungarian, 1-2 sentences, declarative statement only"
    }
  ]
}`;
  }

  /** Goal-specific strategy hints for the AI (in English, output language stays Hungarian) */
  private goalStrategy(
    goal: ContentPlanGoal | null | undefined,
  ): string | null {
    switch (goal) {
      case 'awareness':
        return 'CAMPAIGN GOAL: brand awareness and visibility. Use varied, attention-grabbing hooks. Include many fresh, interesting angles that stop scrolling. Avoid overly technical or repetitive content.';
      case 'education':
        return 'CAMPAIGN GOAL: education. Build a story arc: problem → approach → solution → example. Educational pillars (tips, how-tos, explanations) should dominate. Posts should logically build on each other where possible.';
      case 'conversion':
        return 'CAMPAIGN GOAL: conversion (lead gen / purchase). Posts should be targeted: state the problem → present the solution → CTA. Topics should emphasize customer pain points and value proposition. Avoid overly educational or entertaining content.';
      case 'engagement':
        return 'CAMPAIGN GOAL: audience engagement and interaction. Topics should be community-oriented, opinionated, story-driven, examples that people react to. Avoid one-way or purely informational content.';
      case 'launch':
        return 'CAMPAIGN GOAL: product/service launch. Build hype with a build-up: teaser → preview → detailed introduction → social proof / case study. Earlier posts should be more teaser-like, later posts more concrete product showcases.';
      case 'general':
      default:
        return null;
    }
  }

  private buildUserPrompt(
    plan: ContentPlan,
    brandIdentity: BrandIdentity,
    count: number,
  ): string {
    const config = brandIdentity.config;
    const rules = plan.rules;
    const parts: string[] = [];

    parts.push(
      `Plan EXACTLY ${count} topic-angle pairs for the following campaign.`,
    );
    parts.push('');

    // ── Brand Identity context ──
    parts.push('=== BRAND ===');
    if (brandIdentity.oneLiner)
      parts.push(`One-liner: ${brandIdentity.oneLiner}`);

    const bc = config.brandContext as Record<string, any> | undefined;
    if (bc) {
      if (bc.description) parts.push(`Company description: ${bc.description}`);
      if (bc.products?.length)
        parts.push(`Products: ${bc.products.join(', ')}`);
      if (bc.uvp) parts.push(`Unique value proposition: ${bc.uvp}`);
      if (bc.painPoints) parts.push(`Problem solved: ${bc.painPoints}`);
    }

    const audience = config.audience as Record<string, any> | undefined;
    if (audience) {
      parts.push('');
      parts.push('=== AUDIENCE ===');
      if (audience.persona) parts.push(`Ideal reader: ${audience.persona}`);
      if (audience.interests?.length)
        parts.push(`Interests: ${audience.interests.join(', ')}`);
      if (audience.language) {
        parts.push(
          `Address style: ${audience.language.formal ? 'formal' : 'informal'}`,
        );
      }
    }

    const tone = config.toneProfile as Record<string, number> | undefined;
    if (tone) {
      parts.push('');
      parts.push(`=== TONE ===`);
      parts.push(
        `Humor: ${tone.humor ?? 50}/100, Formality: ${tone.formality ?? 50}/100, Enthusiasm: ${tone.enthusiasm ?? 50}/100`,
      );
    }

    // Competitors
    const competitors = config.competitors as string[] | undefined;
    if (competitors?.length) {
      parts.push('');
      parts.push(
        `Competitors (differentiate from them): ${competitors.join(', ')}`,
      );
    }

    // Example posts
    const examples = config.examplePosts as
      | { platform?: string; text?: string }[]
      | undefined;
    if (examples?.length) {
      parts.push('');
      parts.push('=== EXAMPLE POSTS (think in this style) ===');
      examples.slice(0, 3).forEach((ex, i) => {
        parts.push(`${i + 1}. [${ex.platform ?? 'general'}] ${ex.text}`);
      });
    }

    // Performance insights
    const pi = config.performanceInsights as Record<string, any> | undefined;
    if (pi) {
      const bits: string[] = [];
      if (pi.bestTopics?.length)
        bits.push(`Best topics: ${pi.bestTopics.join(', ')}`);
      if (pi.bestFormats?.length)
        bits.push(`Best formats: ${pi.bestFormats.join(', ')}`);
      if (bits.length) {
        parts.push('');
        parts.push('=== LESSONS LEARNED ===');
        parts.push(bits.join('. '));
      }
    }

    // ── Campaign rules ──
    parts.push('');
    parts.push('=== CAMPAIGN SETTINGS ===');

    // Goal-specific strategy
    const goalHint = this.goalStrategy(plan.goal);
    if (goalHint) {
      parts.push('');
      parts.push('=== CAMPAIGN GOAL ===');
      parts.push(goalHint);
      parts.push('');
    }

    const platforms = Array.isArray(plan.channelTargets)
      ? (plan.channelTargets as string[]).join(', ')
      : 'facebook';
    parts.push(`Platforms: ${platforms}`);

    const topics = Array.isArray(rules?.topics)
      ? rules.topics.map((t: any) => `${t.name} (${t.weight}%)`).join(', ')
      : null;
    if (topics) parts.push(`Topics (weighted): ${topics}`);

    const excludeTopics = Array.isArray(rules?.excludeTopics)
      ? (rules.excludeTopics as string[]).join(', ')
      : null;
    if (excludeTopics) parts.push(`Excluded topics: ${excludeTopics}`);

    if (rules?.style) parts.push(`Style: ${String(rules.style)}`);
    if (rules?.length) parts.push(`Post length: ${String(rules.length)}`);
    if (rules?.customInstructions)
      parts.push(`Custom instructions: ${String(rules.customInstructions)}`);

    const dosAndDonts = rules?.dosAndDonts as
      | { dos?: string[]; donts?: string[] }
      | undefined;
    if (dosAndDonts?.dos?.length)
      parts.push(`Rules DO: ${dosAndDonts.dos.join('; ')}`);
    if (dosAndDonts?.donts?.length)
      parts.push(`Rules DON'T: ${dosAndDonts.donts.join('; ')}`);

    const ctaLib = rules?.ctaLibrary as unknown[] | undefined;
    if (ctaLib?.length) {
      const ctaTexts = ctaLib
        .map((c: any) => (typeof c === 'string' ? c : c?.text))
        .filter(Boolean);
      if (ctaTexts.length) parts.push(`CTA library: ${ctaTexts.join('; ')}`);
    }

    parts.push('');
    parts.push(
      `Return EXACTLY ${count} items in the posts array. Each item must be a unique topic+angle pair. Remember: topic and angle MUST be written in Hungarian.`,
    );

    return parts.join('\n');
  }
}
