import { Logger } from '@nestjs/common';
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectModel } from '@nestjs/sequelize';
import { Post, PostSource, PostStatus, Platform } from '../../posts/post.model';
import { PostRevision, ChangeType } from '../../posts/post-revision.model';
import { BrandIdentity } from '../../brand-identities/brand-identity.model';
import { ContentPlan } from '../../content-plans/content-plan.model';
import { AiService } from '../../ai/ai.service';
import { PromptBuilderService } from '../../posts/prompt-builder.service';
import { BillingService } from '../../billing/billing.service';
import { AppLoggerService } from '../../app-logger/app-logger.service';
import { UsageEventType } from '../../usage/usage-event.model';
import { QUEUE_GENERATE_POST } from '../publishing.constants';
import type { GenerateJobData } from '../generate-job.interface';

/**
 * Worker that generates a single post via AI.
 * Used by the weekly batch generator cron — each slot becomes one job in this queue.
 * Generated posts have status: needs_review.
 */
@Processor(QUEUE_GENERATE_POST, { concurrency: 5 })
export class GeneratePostWorker extends WorkerHost {
  private readonly logger = new Logger(GeneratePostWorker.name);

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(PostRevision) private readonly revisionModel: typeof PostRevision,
    @InjectModel(BrandIdentity) private readonly brandIdentityModel: typeof BrandIdentity,
    @InjectModel(ContentPlan) private readonly contentPlanModel: typeof ContentPlan,
    private readonly aiService: AiService,
    private readonly promptBuilder: PromptBuilderService,
    private readonly billing: BillingService,
    private readonly appLogger: AppLoggerService,
  ) {
    super();
  }

  async process(job: Job<GenerateJobData>) {
    const { postId, groupId, contentPlanId, brandIdentityId, platform, scheduledFor, userId } = job.data;
    const startTime = Date.now();

    this.logger.log(`Generating content for planned post ${postId}, platform ${platform}`);

    // Load the planned post
    const post = await this.postModel.findByPk(postId);
    if (!post) throw new Error(`Post ${postId} not found`);
    if (post.status !== PostStatus.PLANNED) {
      this.logger.warn(`Post ${postId} is no longer planned (status: ${post.status}), skipping`);
      return { postId, skipped: true };
    }

    // Load brand identity
    const brandIdentity = await this.brandIdentityModel.findByPk(brandIdentityId);
    if (!brandIdentity) throw new Error(`BrandIdentity ${brandIdentityId} not found`);

    // Load content plan for rules
    const contentPlan = await this.contentPlanModel.findByPk(contentPlanId);
    if (!contentPlan) throw new Error(`ContentPlan ${contentPlanId} not found`);

    // Build prompt from brand identity + content plan rules
    const systemPrompt = this.promptBuilder.buildSystemPrompt(
      brandIdentity.config as Record<string, unknown>,
      brandIdentity.oneLiner,
      platform as Platform,
    );

    // Build user prompt — use pre-planned topic+angle if available (Calendar Intelligence)
    let userPrompt: string;
    if (post.topic || post.angle) {
      const parts: string[] = ['Generálj egy bejegyzést az alábbi előre megtervezett téma alapján.'];
      if (post.topic) parts.push(`Téma: ${post.topic}`);
      if (post.angle) parts.push(`Megközelítés: ${post.angle}`);
      userPrompt = parts.join('\n');
    } else {
      const rules = contentPlan.rules as Record<string, unknown> | null;
      const topics = Array.isArray(rules?.topics)
        ? (rules.topics as any[]).map((t: any) => (typeof t === 'string' ? t : t.name)).filter(Boolean)
        : [];
      userPrompt = topics.length > 0
        ? `Generálj egy bejegyzést az alábbi témák egyikéről: ${topics.join(', ')}.`
        : 'Generálj egy bejegyzést a Márkakép alapján.';
    }

    // Generate with AI
    const generatedText = await this.aiService.generateText(systemPrompt, userPrompt, { groupId, userId });
    if (!generatedText) throw new Error('AI did not return content');

    // Update the planned post → needs_review
    await post.update({
      contentText: generatedText,
      status: PostStatus.NEEDS_REVIEW,
      generatedAt: new Date(),
    });

    // Create revision
    await this.revisionModel.create({
      postId: post.id,
      changeType: ChangeType.GENERATED,
      snapshot: { contentText: generatedText, platform },
      editorUserId: userId,
    });

    // Log usage event
    await this.billing.logEvent(groupId, userId, UsageEventType.GENERATION, post.id, {
      platform,
      contentPlanId,
      source: 'semi_auto_batch',
    });

    const duration = Date.now() - startTime;
    void this.appLogger.log({
      module: 'publisher',
      action: 'generate_post_success',
      groupId,
      durationMs: duration,
      data: { postId: post.id, platform, scheduledFor },
    });

    this.logger.log(`Generated content for post ${post.id} in ${duration}ms`);

    return { postId: post.id };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<GenerateJobData>, error: Error) {
    this.logger.error(
      `Failed to generate post for group ${job.data.groupId} (attempt ${job.attemptsMade}/${job.opts.attempts}): ${error.message}`,
    );

    void this.appLogger.log({
      module: 'publisher',
      action: 'generate_post_failed',
      level: 'error',
      groupId: job.data.groupId,
      data: {
        contentPlanId: job.data.contentPlanId,
        platform: job.data.platform,
        attempt: job.attemptsMade,
        error: error.message,
      },
    });
  }
}
