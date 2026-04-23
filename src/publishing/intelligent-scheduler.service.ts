import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { addDays, format, parseISO } from 'date-fns';
import { AiService } from '../ai/ai.service';
import {
  ContentPlan,
  ContentPlanGoal,
} from '../content-plans/content-plan.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';

export interface IntelligentPost {
  scheduledFor: Date;
  platform: string;
  topic: string;
  angle: string;
  reasoning?: string;
}

interface AiPlannedPost {
  date: string;
  time: string;
  platform: string;
  topic: string;
  angle: string;
  reasoning?: string;
}

interface AiResponse {
  posts: AiPlannedPost[];
}

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Calendar Intelligence — AI plans date+time+topic+angle together (Pro+).
 *
 * Unlike CalendarPlannerService (which only generates topic+angle for
 * algorithmically-fixed slots), this service lets the AI decide *when*
 * to post based on audience, platform best practices and goal.
 */
@Injectable()
export class IntelligentSchedulerService {
  private readonly logger = new Logger(IntelligentSchedulerService.name);

  constructor(
    private readonly aiService: AiService,
    @InjectModel(BrandIdentity)
    private readonly brandIdentityModel: typeof BrandIdentity,
  ) {}

  async plan(
    plan: ContentPlan,
    targetCount: number,
  ): Promise<IntelligentPost[]> {
    if (targetCount <= 0) return [];
    if (!plan.startDate) {
      this.logger.warn(
        `Plan ${plan.id} has no startDate — cannot run intelligent scheduling`,
      );
      return [];
    }

    const brandIdentity = await this.brandIdentityModel.findByPk(
      plan.brandIdentityId,
    );
    if (!brandIdentity) {
      this.logger.warn(`BrandIdentity ${plan.brandIdentityId} not found`);
      return [];
    }

    const startDate = plan.startDate;
    const endDate =
      plan.endDate ?? format(addDays(parseISO(startDate), 30), 'yyyy-MM-dd');
    const platforms = this.getPlatforms(plan);
    if (platforms.length === 0) {
      this.logger.warn(`Plan ${plan.id} has no platforms`);
      return [];
    }

    const systemPrompt = this.buildSystemPrompt();
    const userPrompt = this.buildUserPrompt(plan, brandIdentity, {
      startDate,
      endDate,
      platforms,
      targetCount,
    });

    const result = await this.aiService.generateStructuredJson<AiResponse>(
      systemPrompt,
      userPrompt,
      { groupId: plan.groupId },
    );

    if (!result?.posts || !Array.isArray(result.posts)) {
      this.logger.warn('Intelligent scheduling returned invalid response');
      return [];
    }

    const validated = this.validateAndParse(result.posts, {
      startDate,
      endDate,
      platforms,
      targetCount,
    });

    this.logger.log(
      `IntelligentScheduler planned ${validated.length}/${targetCount} posts for plan ${plan.id}`,
    );
    return validated;
  }

  // ── Validation ──────────────────────────────────────────────────────

  private validateAndParse(
    raw: AiPlannedPost[],
    ctx: {
      startDate: string;
      endDate: string;
      platforms: string[];
      targetCount: number;
    },
  ): IntelligentPost[] {
    const start = parseISO(ctx.startDate);
    const end = parseISO(ctx.endDate);
    const platformSet = new Set(ctx.platforms);
    const now = new Date();

    const valid: IntelligentPost[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      if (
        !item.date ||
        !item.time ||
        !item.platform ||
        !item.topic ||
        !item.angle
      )
        continue;
      if (!TIME_REGEX.test(item.time)) continue;
      if (!platformSet.has(item.platform)) continue;

      const scheduledFor = new Date(`${item.date}T${item.time}:00`);
      if (Number.isNaN(scheduledFor.getTime())) continue;
      if (scheduledFor < start || scheduledFor > addDays(end, 1)) continue;
      if (scheduledFor <= now) continue;

      valid.push({
        scheduledFor,
        platform: item.platform,
        topic: String(item.topic).trim(),
        angle: String(item.angle).trim(),
        reasoning: item.reasoning ? String(item.reasoning).trim() : undefined,
      });
    }

    // Sort chronologically and trim to target count (AI may return more/fewer)
    valid.sort((a, b) => a.scheduledFor.getTime() - b.scheduledFor.getTime());
    return valid.slice(0, ctx.targetCount);
  }

  // ── Prompt building ─────────────────────────────────────────────────

  private buildSystemPrompt(): string {
    return `You are a social media scheduling AI. Your task: design a complete posting calendar — when to post, what to post, and on which platform.

RULES:
- Respond with VALID JSON ONLY, in the exact structure specified
- Choose dates within the given date range (inclusive)
- Choose times in 24-hour HH:MM format (e.g. "09:30", "14:00", "19:45")
- Use only the platforms provided
- Distribute posts across the date range (avoid clumping all in one week)
- TOPIC CLUSTERING BAN: do not place two consecutive posts about the same topic, and do not repeat the same topic within 48 hours
- Never repeat the same angle — every angle must be unique
- The angle MUST always be a declarative statement, NEVER include questions or question marks
- Pick times that match the audience and platform best practices:
  * LinkedIn — Tue/Wed/Thu mornings (08:00–11:00) work best for B2B
  * Facebook — afternoons and evenings (13:00–20:00)
  * Instagram — lunchtime and evening (12:00–14:00, 19:00–21:00)
  * X / Twitter — mornings (08:00–10:00) and lunch (12:00–13:00)
- Distribute topics proportionally based on the provided weights
- Avoid excluded topics
- Honor all hard constraints (excluded weekdays/hours)
- Keep the brand's tone, audience and goal in mind
- Provide a short "reasoning" (1 sentence in Hungarian) for each post explaining WHY this date+time+topic was chosen
- Return EXACTLY the requested number of posts
- The "topic", "angle" and "reasoning" fields MUST BE WRITTEN IN HUNGARIAN (the brand operates on the Hungarian market)

RESPONSE FORMAT:
{
  "posts": [
    {
      "date": "YYYY-MM-DD",
      "time": "HH:MM",
      "platform": "linkedin",
      "topic": "Topic name in Hungarian",
      "angle": "Concrete angle/hook in Hungarian, 1-2 sentences, declarative statement only",
      "reasoning": "1 sentence in Hungarian explaining why this slot/topic was chosen"
    }
  ]
}`;
  }

  private goalStrategy(
    goal: ContentPlanGoal | null | undefined,
  ): string | null {
    switch (goal) {
      case 'awareness':
        return 'CAMPAIGN GOAL: brand awareness. Use a denser frequency with varied, attention-grabbing hooks. Pick prime-time slots that maximize reach.';
      case 'education':
        return 'CAMPAIGN GOAL: education. Build a narrative arc across the campaign: problem → approach → solution → example. Space posts to allow learning. Educational pillars (tips, how-tos, explanations) should dominate.';
      case 'conversion':
        return 'CAMPAIGN GOAL: conversion. Fewer but better-timed posts. Prefer slots when the audience is ready to act (lunch breaks, evenings). Posts should follow problem → solution → CTA structure.';
      case 'engagement':
        return 'CAMPAIGN GOAL: engagement. Pick slots when the audience is most likely to react (early morning, lunch, evening). Topics should be opinionated, story-driven, community-oriented.';
      case 'launch':
        return 'CAMPAIGN GOAL: product/service launch. Build hype with a build-up: early posts are teasers, middle posts are previews, later posts are detailed introductions and social proof.';
      case 'general':
      default:
        return null;
    }
  }

  private buildUserPrompt(
    plan: ContentPlan,
    brandIdentity: BrandIdentity,
    ctx: {
      startDate: string;
      endDate: string;
      platforms: string[];
      targetCount: number;
    },
  ): string {
    const config = brandIdentity.config;
    const rules = plan.rules;
    const parts: string[] = [];

    parts.push(
      `Design EXACTLY ${ctx.targetCount} posts for the campaign below. Decide the date, time, platform, topic and angle for each post.`,
    );
    parts.push('');
    parts.push(`Date range: ${ctx.startDate} → ${ctx.endDate} (inclusive)`);
    parts.push(`Platforms available: ${ctx.platforms.join(', ')}`);
    parts.push('');

    // ── Brand ──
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

    // ── Audience ──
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

    // ── Tone ──
    const tone = config.toneProfile as Record<string, number> | undefined;
    if (tone) {
      parts.push('');
      parts.push('=== TONE ===');
      parts.push(
        `Humor: ${tone.humor ?? 50}/100, Formality: ${tone.formality ?? 50}/100, Enthusiasm: ${tone.enthusiasm ?? 50}/100`,
      );
    }

    // ── Performance insights ──
    const pi = config.performanceInsights as Record<string, any> | undefined;
    if (pi) {
      const bits: string[] = [];
      if (pi.bestTopics?.length)
        bits.push(`Best-performing topics: ${pi.bestTopics.join(', ')}`);
      if (pi.bestFormats?.length)
        bits.push(`Best-performing formats: ${pi.bestFormats.join(', ')}`);
      if (pi.bestTimes)
        bits.push(`Best times: ${JSON.stringify(pi.bestTimes)}`);
      if (bits.length) {
        parts.push('');
        parts.push('=== LESSONS LEARNED (prefer these) ===');
        parts.push(bits.join('. '));
      }
    }

    // ── Goal ──
    const goalHint = this.goalStrategy(plan.goal);
    if (goalHint) {
      parts.push('');
      parts.push('=== CAMPAIGN GOAL ===');
      parts.push(goalHint);
    }

    // ── Topics & rules ──
    parts.push('');
    parts.push('=== CAMPAIGN RULES ===');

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

    // ── Hard constraints (cadence reused as soft hints) ──
    const cadence = plan.cadence as Record<string, any> | null;
    if (cadence) {
      parts.push('');
      parts.push('=== SCHEDULING HINTS (soft preferences) ===');
      if (Array.isArray(cadence.activeDays) && cadence.activeDays.length > 0) {
        const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const labels = (cadence.activeDays as number[])
          .map((d) => dayNames[d] ?? `${d}`)
          .join(', ');
        parts.push(`Preferred posting days: ${labels}`);
      }
      const ah = cadence.activeHours as
        | { start?: string; end?: string }
        | undefined;
      if (ah?.start && ah?.end)
        parts.push(`Preferred hours: ${ah.start} – ${ah.end}`);
      const qh = cadence.quietHours as
        | { start?: string; end?: string }
        | undefined;
      if (qh?.start && qh?.end)
        parts.push(`AVOID hours: ${qh.start} – ${qh.end} (hard constraint)`);
    }

    parts.push('');
    parts.push(
      `Return EXACTLY ${ctx.targetCount} posts in the "posts" array, sorted by date. Remember: topic, angle and reasoning MUST be written in Hungarian.`,
    );

    return parts.join('\n');
  }

  private getPlatforms(plan: ContentPlan): string[] {
    const targets = plan.channelTargets as unknown;
    if (Array.isArray(targets)) {
      return targets
        .map((t: any) => (typeof t === 'string' ? t : t?.platform))
        .filter(Boolean);
    }
    return [];
  }
}
