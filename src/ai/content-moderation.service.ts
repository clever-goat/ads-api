import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { AppLoggerService } from '../app-logger/app-logger.service';

/**
 * Moderation categories OpenAI returns. We block on the severe ones outright
 * and only log the rest. The distinction matters because false positives
 * (e.g. harassment flag on an edgy marketing line) should not silently kill
 * the user's draft — but sexual/minors never has a legitimate use case.
 */
const HARD_BLOCK_CATEGORIES = new Set<string>([
  'sexual/minors',
  'self-harm/instructions',
  'violence/graphic',
  'harassment/threatening',
  'hate/threatening',
  'illicit/violent',
]);

export interface ModerationContext {
  groupId?: string;
  userId?: string;
  /** Which call-site triggered the check — used in logs for attribution. */
  source: 'post_generate' | 'post_chat' | 'image_generate' | 'post_output' | 'campaign_topics';
}

export interface ModerationResult {
  /** Raw: OpenAI flagged ANY category. */
  flagged: boolean;
  /** Severity-filtered: a hard-block category was flagged. */
  blocked: boolean;
  /** Which categories OpenAI flagged. */
  flaggedCategories: string[];
  /** Which of those are in our hard-block list. */
  blockedCategories: string[];
  /** Raw category scores for debugging. */
  scores: Record<string, number>;
}

/**
 * Wraps OpenAI's Moderation API (free, ~20ms latency) to screen user input
 * before it reaches the main LLM, and generated output before it reaches
 * the user. Fails open on API errors — if moderation is down we still let
 * the request through and log loudly, because a stuck moderation service
 * should not break the whole product.
 *
 * Categories it looks at: hate, harassment, self-harm, sexual, violence,
 * illicit. See https://platform.openai.com/docs/guides/moderation.
 *
 * Blocking logic is two-tier:
 *   - `flagged` — OpenAI says "this touches a policy category". We log it.
 *   - `blocked` — subset of categories with no legitimate marketing use
 *     (sexual/minors, self-harm/instructions, violence/graphic, threatening
 *     harassment / hate, violent illicit). These throw a BadRequest so the
 *     draft never reaches the LLM or the user.
 */
@Injectable()
export class ContentModerationService {
  private readonly logger = new Logger(ContentModerationService.name);
  private client: OpenAI | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly appLogger: AppLoggerService,
  ) {
    const apiKey = this.config.get<string>('OPENAI_API_KEY');
    if (apiKey) {
      this.client = new OpenAI({
        apiKey,
        organization: this.config.get<string>('OPENAI_ORG_ID') || undefined,
        project: this.config.get<string>('OPENAI_PROJECT_ID') || undefined,
      });
    } else {
      this.logger.warn(
        'OPENAI_API_KEY not set — moderation will fail-open on every check',
      );
    }
  }

  /**
   * Run moderation. Returns a result the caller can inspect. Never throws
   * on API error — logs and returns `{ flagged: false, blocked: false }`
   * so the main request path stays up.
   */
  async check(text: string, context: ModerationContext): Promise<ModerationResult> {
    const emptyResult: ModerationResult = {
      flagged: false,
      blocked: false,
      flaggedCategories: [],
      blockedCategories: [],
      scores: {},
    };

    // Fail-open path: if we can't call the API, let the request through.
    if (!this.client) return emptyResult;
    // Empty input can't flag anything. Short-circuit so we don't waste the round-trip.
    if (!text || !text.trim()) return emptyResult;

    try {
      const response = await this.client.moderations.create({
        // `omni-moderation-latest` is the current OpenAI recommendation — multi-
        // lingual, same cost (free) as the older text-moderation model.
        model: 'omni-moderation-latest',
        input: text.slice(0, 4000),
      });

      const result = response.results[0];
      if (!result) return emptyResult;

      const flaggedCategories = Object.entries(result.categories)
        .filter(([, on]) => on)
        .map(([name]) => name);

      const blockedCategories = flaggedCategories.filter((c) =>
        HARD_BLOCK_CATEGORIES.has(c),
      );

      const moderationResult: ModerationResult = {
        flagged: result.flagged,
        blocked: blockedCategories.length > 0,
        flaggedCategories,
        blockedCategories,
        scores: result.category_scores as unknown as Record<string, number>,
      };

      if (moderationResult.flagged) {
        void this.appLogger.log({
          module: 'moderation',
          action: moderationResult.blocked ? 'blocked' : 'flagged',
          level: moderationResult.blocked ? 'warn' : 'info',
          groupId: context.groupId,
          userId: context.userId,
          data: {
            source: context.source,
            flaggedCategories,
            blockedCategories,
            // Don't log the full input body — the redactor would scrub some of
            // it anyway, and we only need the signal for incident triage. The
            // actual text lives in posts/media rows under audit-trail.
            textPreview: text.slice(0, 120),
          },
        });
      }

      return moderationResult;
    } catch (err) {
      // Moderation API outage — log, fail-open. The alternative (fail-closed)
      // would turn any OpenAI hiccup into a platform-wide outage.
      this.logger.error(
        `Moderation check failed (source=${context.source}): ${(err as Error).message}`,
      );
      void this.appLogger.log({
        module: 'moderation',
        action: 'error',
        level: 'error',
        groupId: context.groupId,
        userId: context.userId,
        data: { source: context.source, error: (err as Error).message },
      });
      return emptyResult;
    }
  }

  /**
   * Convenience wrapper for input checks: runs the check and throws a
   * 400 BadRequest with a user-friendly message if the content is blocked.
   * Soft-flagged content is NOT thrown — that's a log-only signal.
   */
  async assertInputSafe(
    text: string,
    context: ModerationContext,
  ): Promise<ModerationResult> {
    const result = await this.check(text, context);
    if (result.blocked) {
      throw new BadRequestException({
        code: 'CONTENT_BLOCKED',
        message:
          'A kérésed sérti az ÁSZF 7.2 szabályait (tiltott használat). Próbáld meg másképpen fogalmazni, vagy nézd meg a súgót a közzétehető tartalomról.',
        categories: result.blockedCategories,
      });
    }
    return result;
  }
}
