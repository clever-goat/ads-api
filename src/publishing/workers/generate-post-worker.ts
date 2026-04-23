import { Logger } from '@nestjs/common';
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { Post, PostStatus, Platform } from '../../posts/post.model';
import { PostRevision, ChangeType } from '../../posts/post-revision.model';
import { BrandIdentity } from '../../brand-identities/brand-identity.model';
import { ContentPlan, ImageMode } from '../../content-plans/content-plan.model';
import { MediaAsset } from '../../media-assets/media-asset.model';
import { MediaFolder } from '../../media-assets/media-folder.model';
import { AiService } from '../../ai/ai.service';
import {
  PromptBuilderService,
  sanitizeUserInput,
  sanitizeList,
} from '../../posts/prompt-builder.service';
import { LearningService } from '../../analytics/learning.service';
import { MediaAssetsService } from '../../media-assets/media-assets.service';
import { BillingService } from '../../billing/billing.service';
import { AppLoggerService } from '../../app-logger/app-logger.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationCategory } from '../../notifications/notification.model';
import { UsageEventType } from '../../usage/usage-event.model';
import { Group } from '../../groups/group.model';
import { format as formatDate } from 'date-fns';
import { hu } from 'date-fns/locale';
import { QUEUE_GENERATE_POST } from '../publishing.constants';
import type { GenerateJobData } from '../generate-job.interface';

/**
 * Worker that generates a single post via AI.
 * Used by the weekly batch generator cron — each slot becomes one job in this queue.
 * Generated posts have status: needs_review.
 *
 * After text generation, also handles image attachment based on the content
 * plan's `imageMode`:
 * - 'none': no image
 * - 'ai': DALL-E generates an image, stored in the campaign folder
 * - 'random_from_folders': picks a random image from the configured folders
 */
@Processor(QUEUE_GENERATE_POST, { concurrency: 5 })
export class GeneratePostWorker extends WorkerHost {
  private readonly logger = new Logger(GeneratePostWorker.name);

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(PostRevision)
    private readonly revisionModel: typeof PostRevision,
    @InjectModel(BrandIdentity)
    private readonly brandIdentityModel: typeof BrandIdentity,
    @InjectModel(ContentPlan)
    private readonly contentPlanModel: typeof ContentPlan,
    @InjectModel(MediaAsset)
    private readonly mediaAssetModel: typeof MediaAsset,
    private readonly aiService: AiService,
    private readonly promptBuilder: PromptBuilderService,
    private readonly learning: LearningService,
    private readonly mediaAssets: MediaAssetsService,
    private readonly billing: BillingService,
    private readonly appLogger: AppLoggerService,
    private readonly notifications: NotificationsService,
  ) {
    super();
  }

  async process(job: Job<GenerateJobData>) {
    const {
      postId,
      groupId,
      contentPlanId,
      brandIdentityId,
      platform,
      scheduledFor,
      userId,
    } = job.data;
    const startTime = Date.now();

    this.logger.log(
      `Generating content for planned post ${postId}, platform ${platform}`,
    );

    // Load the planned post
    const post = await this.postModel.findByPk(postId);
    if (!post) throw new Error(`Post ${postId} not found`);
    if (post.status !== PostStatus.PLANNED) {
      this.logger.warn(
        `Post ${postId} is no longer planned (status: ${post.status}), skipping`,
      );
      return { postId, skipped: true };
    }

    // Load brand identity
    const brandIdentity =
      await this.brandIdentityModel.findByPk(brandIdentityId);
    if (!brandIdentity)
      throw new Error(`BrandIdentity ${brandIdentityId} not found`);

    // Load content plan for rules + image config
    const contentPlan = await this.contentPlanModel.findByPk(contentPlanId);
    if (!contentPlan) throw new Error(`ContentPlan ${contentPlanId} not found`);

    // ── Text generation ──────────────────────────────────

    // Merge top-performing historical posts into examplePosts so the model
    // imitates proven-to-work content (AI Learning Loop). No-op below the
    // activation threshold or if the project has disabled the loop.
    const learningExamples = await this.learning.getExamplesForGeneration(
      groupId,
      platform,
    );
    const configForPrompt =
      learningExamples.length > 0
        ? {
            ...brandIdentity.config,
            examplePosts: [
              ...learningExamples.map((ex) => ({
                platform: ex.platform,
                text: ex.contentText,
                note: `Valós korábbi poszt — engagement ${ex.engagementRate.toFixed(2)}%`,
              })),
              ...(Array.isArray(
                (brandIdentity.config as Record<string, unknown>).examplePosts,
              )
                ? ((brandIdentity.config as { examplePosts: unknown[] })
                    .examplePosts as unknown[])
                : []),
            ],
          }
        : brandIdentity.config;

    const systemPrompt = this.promptBuilder.buildSystemPrompt(
      configForPrompt,
      brandIdentity.oneLiner,
      platform as Platform,
    );

    // User-supplied content (topic, angle, rules.topics) also goes into the
    // LLM — sanitize here just like the system prompt does. A malicious topic
    // could otherwise chain-inject even if the brand config is clean.
    let userPrompt: string;
    if (post.topic || post.angle) {
      const parts: string[] = [
        'Generálj egy bejegyzést az alábbi előre megtervezett téma alapján.',
      ];
      const topicSafe = sanitizeUserInput(post.topic);
      const angleSafe = sanitizeUserInput(post.angle);
      if (topicSafe) parts.push(`Téma: ${topicSafe}`);
      if (angleSafe) parts.push(`Megközelítés: ${angleSafe}`);
      userPrompt = parts.join('\n');
    } else {
      const rules = contentPlan.rules;
      const rawTopics = Array.isArray(rules?.topics)
        ? rules.topics
            .map((t: unknown) => {
              if (typeof t === 'string') return t;
              if (t && typeof t === 'object' && 'name' in t)
                return (t as { name: string }).name;
              return null;
            })
            .filter(Boolean)
        : [];
      const topics = sanitizeList(rawTopics);
      userPrompt =
        topics.length > 0
          ? `Generálj egy bejegyzést az alábbi témák egyikéről: ${topics.join(', ')}.`
          : 'Generálj egy bejegyzést a Márkakép alapján.';
    }

    let generatedText = await this.aiService.generateText(
      systemPrompt,
      userPrompt,
      { groupId, userId },
    );
    if (!generatedText) throw new Error('AI did not return content');

    // If AI rejected the topic-based prompt, retry with a simpler brand-based prompt
    if (this.isRejection(generatedText)) {
      this.logger.warn(
        `AI rejected topic-based prompt for post ${postId}, retrying with simplified prompt`,
      );
      const fallbackPrompt = post.topic
        ? `Írj egy social media bejegyzést a következő témáról: ${post.topic}. Készíts egy informatív, értékes posztot.`
        : 'Generálj egy bejegyzést a Márkakép alapján.';

      generatedText = await this.aiService.generateText(
        systemPrompt,
        fallbackPrompt,
        { groupId, userId },
      );
      if (!generatedText) throw new Error('AI did not return content on retry');

      // If still rejected, leave as planned for next batch cycle
      if (this.isRejection(generatedText)) {
        this.logger.warn(
          `AI rejected fallback prompt for post ${postId}, leaving as planned`,
        );
        return { postId, skipped: true, reason: 'ai_rejection' };
      }
    }

    // ── Image attachment ─────────────────────────────────

    let mediaAssetId: string | null = null;

    try {
      mediaAssetId = await this.resolveImage(
        contentPlan,
        groupId,
        userId,
        generatedText,
      );
    } catch (err) {
      // Image failure should NOT block text generation — log and continue
      this.logger.warn(
        `Image attachment failed for post ${postId}: ${(err as Error).message}`,
      );
    }

    // ── Update post ──────────────────────────────────────

    // Autopilot: skip the needs_review queue entirely, send the post straight
    // to `scheduled` so the PublishScheduler picks it up at its slot time.
    // semi_auto and manual (not used here) → needs_review.
    const isAutopilot = contentPlan.publishMode === 'autopilot';
    const nextStatus =
      isAutopilot && post.scheduledFor
        ? PostStatus.SCHEDULED
        : PostStatus.NEEDS_REVIEW;

    await post.update({
      contentText: generatedText,
      status: nextStatus,
      generatedAt: new Date(),
      ...(mediaAssetId ? { mediaAssetId } : {}),
    });

    // Create revision for the generation itself.
    await this.revisionModel.create({
      postId: post.id,
      changeType: ChangeType.GENERATED,
      snapshot: { contentText: generatedText, platform, mediaAssetId },
      editorUserId: userId,
    });

    // Autopilot also needs an explicit approval revision so the audit trail
    // shows that the post went out without a human review — in hindsight
    // support can explain exactly why a post was published unattended.
    if (isAutopilot && nextStatus === PostStatus.SCHEDULED) {
      await this.revisionModel.create({
        postId: post.id,
        changeType: ChangeType.APPROVAL_EVENT,
        snapshot: { autoApproved: true, publishMode: 'autopilot' },
        diff: { cascade: 'autopilot_auto_scheduled' },
        editorUserId: null,
      });
    }

    // Log usage event
    await this.billing.logEvent(
      groupId,
      userId,
      UsageEventType.GENERATION,
      post.id,
      {
        platform,
        contentPlanId,
        source: isAutopilot ? 'autopilot_batch' : 'semi_auto_batch',
        autoScheduled: isAutopilot && nextStatus === PostStatus.SCHEDULED,
      },
    );

    // Post-generation notification: autopilot gets a "heads up, we scheduled
    // one" ping; semi_auto gets a "you need to review this" ping so the user
    // knows to open the calendar.
    const group = await Group.findByPk(groupId, {
      attributes: ['organizationId'],
    });
    if (group) {
      const preview = generatedText.slice(0, 60);

      if (isAutopilot && nextStatus === PostStatus.SCHEDULED && post.scheduledFor) {
        const scheduledAt = formatDate(
          post.scheduledFor,
          'yyyy. MMMM d. HH:mm',
          { locale: hu },
        );
        this.notifications
          .send({
            orgId: group.organizationId,
            groupId,
            category: NotificationCategory.POST_AUTO_SCHEDULED,
            titleKey: 'post_auto_scheduled.title',
            bodyKey: 'post_auto_scheduled.body',
            bodyVars: { scheduledAt, preview },
            metadata: { postId: post.id, contentPlanId },
          })
          .catch((err: Error) =>
            this.logger.warn(
              `post_auto_scheduled notification failed: ${err.message}`,
            ),
          );
      } else if (nextStatus === PostStatus.NEEDS_REVIEW) {
        this.notifications
          .send({
            orgId: group.organizationId,
            groupId,
            category: NotificationCategory.POST_NEEDS_REVIEW,
            titleKey: 'post_needs_review.title',
            bodyKey: 'post_needs_review.body',
            bodyVars: { preview },
            metadata: { postId: post.id, contentPlanId },
          })
          .catch((err: Error) =>
            this.logger.warn(
              `post_needs_review notification failed: ${err.message}`,
            ),
          );
      }
    }

    const duration = Date.now() - startTime;
    void this.appLogger.log({
      module: 'publisher',
      action: 'generate_post_success',
      groupId,
      durationMs: duration,
      data: { postId: post.id, platform, scheduledFor, mediaAssetId },
    });

    this.logger.log(`Generated content for post ${post.id} in ${duration}ms`);
    return { postId: post.id };
  }

  // ── Image resolution ───────────────────────────────────

  /**
   * Resolve an image for the post based on the content plan's imageMode.
   * Returns the mediaAssetId or null.
   */
  private async resolveImage(
    plan: ContentPlan,
    groupId: string,
    userId: string,
    postContent: string,
  ): Promise<string | null> {
    switch (plan.imageMode) {
      case ImageMode.AI:
        return this.generateAiImage(plan, groupId, userId, postContent);

      case ImageMode.RANDOM_FROM_FOLDERS:
        return this.pickRandomFromFolders(plan, groupId);

      case ImageMode.NONE:
      default:
        return null;
    }
  }

  /**
   * Generate an AI image (DALL-E) and store it in the campaign's folder.
   */
  private async generateAiImage(
    plan: ContentPlan,
    groupId: string,
    userId: string,
    postContent: string,
  ): Promise<string | null> {
    // Find the campaign's auto-created folder
    const folder = await MediaFolder.findOne({
      where: { groupId, contentPlanId: plan.id },
    });

    // Let the campaign override the brand's visual identity if set.
    const rules = (plan.rules ?? {}) as Record<string, unknown>;
    const visualOverrides = rules.visualOverrides as
      | {
          imageStyle?: string;
          moodKeywords?: string[];
          avoid?: string[];
          styleNotes?: string;
        }
      | undefined;

    const asset = await this.mediaAssets.generateImage(
      groupId,
      {
        postContent,
        folderId: folder?.id,
        ...(visualOverrides && { visualOverrides }),
      },
      userId,
    );

    this.logger.log(
      `AI-generated image ${asset.id} for campaign "${plan.name}"`,
    );
    return asset.id;
  }

  /**
   * Pick a random image from the folders configured on the content plan.
   * Avoids picking the same image that was used in the most recent post
   * of the same campaign (no immediate repeats).
   */
  private async pickRandomFromFolders(
    plan: ContentPlan,
    groupId: string,
  ): Promise<string | null> {
    const folderIds = plan.imageFolderIds;
    if (!folderIds || folderIds.length === 0) {
      this.logger.warn(
        `Plan ${plan.id} has imageMode=random_from_folders but no imageFolderIds`,
      );
      return null;
    }

    // Find the most recently used image in this campaign (to avoid immediate repeat)
    const lastPost = await this.postModel.findOne({
      where: {
        contentPlanId: plan.id,
        mediaAssetId: { [Op.ne]: null },
      },
      order: [['createdAt', 'DESC']],
      attributes: ['mediaAssetId'],
    });
    const excludeId = lastPost?.mediaAssetId ?? null;

    // Pick a random asset from the configured folders
    const assets = await this.mediaAssetModel.findAll({
      where: { groupId, folderId: folderIds },
      attributes: ['id'],
    });

    if (assets.length === 0) {
      this.logger.warn(
        `No images found in folders [${folderIds.join(', ')}] for plan ${plan.id}`,
      );
      return null;
    }

    // Filter out the last-used image (if possible)
    const candidates = excludeId
      ? assets.filter((a) => a.id !== excludeId)
      : assets;
    const pool = candidates.length > 0 ? candidates : assets;

    const picked = pool[Math.floor(Math.random() * pool.length)];
    this.logger.log(
      `Picked random image ${picked.id} from ${pool.length} candidates for plan "${plan.name}"`,
    );
    return picked.id;
  }

  /**
   * Narrow heuristic: only treat the response as a refusal if it opens with
   * one of a handful of phrases the model is instructed to use. Checking
   * `.includes()` over the whole body false-positived on legitimate posts
   * that happened to mention "social media posztot".
   */
  private isRejection(text: string): boolean {
    const head = text.trim().slice(0, 120).toLowerCase();
    const openers = [
      'sajnos ehhez nem tudok posztot',
      'sajnos ez nem poszt',
      'sajnos nem tudok posztot',
      'nem tudok erre posztot',
      'ezt nem tudom poszt',
    ];
    return openers.some((pattern) => head.includes(pattern));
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
