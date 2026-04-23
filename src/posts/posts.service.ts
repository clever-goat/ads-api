import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Post, PostSource, PostStatus, Platform } from './post.model';
import { PostRevision, ChangeType } from './post-revision.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { MediaAsset } from '../media-assets/media-asset.model';
import { AiService } from '../ai/ai.service';
import { ContentModerationService } from '../ai/content-moderation.service';
import { PromptBuilderService } from './prompt-builder.service';
import { LearningService } from '../analytics/learning.service';
import { BillingService } from '../billing/billing.service';
import { PublishDispatcher } from '../publishing/publish-dispatcher.service';
import { UsageEventType } from '../usage/usage-event.model';
import { GeneratePostDto } from './dto/generate-post.dto';
import { ChatMessageDto } from './dto/chat-message.dto';
import { UpdatePostDto } from './dto/update-post.dto';

@Injectable()
export class PostsService {
  private readonly logger = new Logger(PostsService.name);

  constructor(
    @InjectModel(Post)
    private readonly postModel: typeof Post,
    @InjectModel(PostRevision)
    private readonly revisionModel: typeof PostRevision,
    @InjectModel(BrandIdentity)
    private readonly brandIdentityModel: typeof BrandIdentity,
    @InjectModel(ContentPlan)
    private readonly contentPlanModel: typeof ContentPlan,
    private readonly aiService: AiService,
    private readonly moderation: ContentModerationService,
    private readonly promptBuilder: PromptBuilderService,
    private readonly learning: LearningService,
    private readonly billing: BillingService,
    private readonly publishDispatcher: PublishDispatcher,
  ) {}

  /**
   * Merge the current Brand Identity config with learning-loop examples, so
   * `buildSystemPrompt` sees them in the `examplePosts` section. Empty-array
   * if the loop is disabled or below the activation threshold — a no-op.
   */
  private async enrichConfigWithLearning(
    groupId: string,
    platform: Platform,
    config: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const examples = await this.learning.getExamplesForGeneration(
      groupId,
      platform,
    );
    if (examples.length === 0) return config;

    const existing = Array.isArray((config as Record<string, unknown>).examplePosts)
      ? ((config as { examplePosts: unknown[] }).examplePosts as unknown[])
      : [];

    const learned = examples.map((ex) => ({
      platform: ex.platform,
      text: ex.contentText,
      note: `Valós korábbi poszt — engagement ${ex.engagementRate.toFixed(2)}%`,
    }));

    return {
      ...config,
      // Put learned examples first so they're the "anchors" the model imitates.
      examplePosts: [...learned, ...existing],
    };
  }

  async generate(groupId: string, dto: GeneratePostDto, userId: string) {
    // Load content plan + brand identity
    const contentPlan = await this.contentPlanModel.findOne({
      where: { id: dto.contentPlanId, groupId },
    });
    if (!contentPlan) throw new BadRequestException('Content Plan not found');

    const brandIdentity = await this.brandIdentityModel.findOne({
      where: { id: contentPlan.brandIdentityId, groupId },
    });
    if (!brandIdentity) throw new BadRequestException('Brand Identity not found');

    // Rate limit check
    await this.billing.checkCanGenerate(groupId);

    // Content moderation — screen the user's prompt before it reaches the LLM.
    // Hard-blocked categories (sexual/minors, violent illicit, self-harm instructions,
    // threatening hate/harassment) throw 400 before we burn any AI budget.
    await this.moderation.assertInputSafe(dto.prompt, {
      groupId,
      userId,
      source: 'post_generate',
    });

    // Build prompt — merge in learning-loop examples if the project qualifies.
    const platform = dto.platform as Platform;
    const enrichedConfig = await this.enrichConfigWithLearning(
      groupId,
      platform,
      brandIdentity.config as Record<string, unknown>,
    );
    const systemPrompt = this.promptBuilder.buildSystemPrompt(
      enrichedConfig,
      brandIdentity.oneLiner,
      platform,
    );

    let userPrompt = dto.prompt;
    if (dto.length) {
      const lengthMap = { short: 'Legyen rövid (max 300 karakter)', medium: 'Legyen közepes hosszúságú (500-800 karakter)', long: 'Legyen hosszabb (800-1500 karakter)' };
      userPrompt += `\n\n${lengthMap[dto.length] ?? ''}`;
    }

    // Generate with AI
    const generatedText = await this.aiService.generateText(systemPrompt, userPrompt, { groupId, userId });
    if (!generatedText) {
      throw new BadRequestException('Az AI nem tudott tartalmat generálni. Próbáld újra.');
    }

    // Check if AI rejected the request (not a social media post)
    if (this.isRejection(generatedText)) {
      return {
        post: null,
        rejected: true,
        agentMessage: generatedText,
      };
    }

    // Create post
    const post = await this.postModel.create({
      groupId,
      contentPlanId: contentPlan.id,
      brandIdentityId: brandIdentity.id,
      source: PostSource.CONTENT_PLAN,
      status: PostStatus.DRAFT,
      contentText: generatedText,
      platform,
      generatedAt: new Date(),
      createdBy: userId,
      chatHistory: dto.mode === 'chat' ? [
        { role: 'user', content: dto.prompt, timestamp: new Date().toISOString() },
        { role: 'agent', content: generatedText, timestamp: new Date().toISOString() },
      ] : null,
    });

    // Create revision
    await this.revisionModel.create({
      postId: post.id,
      changeType: ChangeType.GENERATED,
      snapshot: { contentText: generatedText, platform },
      editorUserId: userId,
    });

    // Log usage event
    await this.billing.logEvent(groupId, userId, UsageEventType.GENERATION, post.id, { platform, contentPlanId: contentPlan.id });

    const maxIterations = await this.billing.getMaxIterations(groupId);

    return {
      post,
      iterations: { current: 1, max: maxIterations },
      agentMessage: dto.mode === 'chat'
        ? 'Készítettem egy posztot. Mit gondolsz?'
        : undefined,
    };
  }

  async chat(postId: string, groupId: string, dto: ChatMessageDto, userId: string) {
    const post = await this.postModel.findOne({ where: { id: postId, groupId } });
    if (!post) throw new NotFoundException('Post not found');
    if (post.status !== PostStatus.DRAFT) {
      throw new BadRequestException('Csak draft posztot lehet iterálni');
    }

    // Check iteration limit
    const history = (post.chatHistory ?? []) as { role: string; content: string }[];
    const maxIterations = await this.billing.getMaxIterations(groupId);
    const currentIterations = history.filter((h) => h.role === 'user').length;
    if (currentIterations >= maxIterations) {
      throw new BadRequestException(
        `Elérted a maximális iterációs limitet (${maxIterations}). Fogadd el a posztot vagy hozz létre újat.`,
      );
    }

    // Content moderation — screen the iteration message before it reaches the LLM.
    await this.moderation.assertInputSafe(dto.message, {
      groupId,
      userId,
      source: 'post_chat',
    });

    // Load brand identity for prompt
    const brandIdentity = await this.brandIdentityModel.findByPk(post.brandIdentityId);
    if (!brandIdentity) throw new BadRequestException('Brand Identity not found');

    const enrichedConfig = await this.enrichConfigWithLearning(
      groupId,
      post.platform as Platform,
      brandIdentity.config as Record<string, unknown>,
    );
    const systemPrompt = this.promptBuilder.buildSystemPrompt(
      enrichedConfig,
      brandIdentity.oneLiner,
      post.platform as Platform,
    );

    // Build messages from chat history
    const messages = [
      ...history.map((h) => ({ role: h.role === 'agent' ? 'assistant' : 'user', content: h.content })),
      { role: 'user', content: dto.message },
    ];

    // Generate with context
    const updatedText = await this.aiService.generateWithMessages(systemPrompt, messages, { groupId, userId });
    if (!updatedText) {
      throw new BadRequestException('Az AI nem tudott válaszolni. Próbáld újra.');
    }

    // Check if AI rejected the request
    if (this.isRejection(updatedText)) {
      // Add to chat history but don't update the post content
      const rejectionHistory = [
        ...history,
        { role: 'user', content: dto.message, timestamp: new Date().toISOString() },
        { role: 'agent', content: updatedText, timestamp: new Date().toISOString() },
      ];
      await post.update({ chatHistory: rejectionHistory });

      const newIterationCount = currentIterations + 1;
      return {
        post: await this.postModel.findByPk(postId),
        rejected: true,
        iterations: { current: newIterationCount, max: maxIterations },
        agentMessage: updatedText,
      };
    }

    // Update post + chat history
    const updatedHistory = [
      ...history,
      { role: 'user', content: dto.message, timestamp: new Date().toISOString() },
      { role: 'agent', content: updatedText, timestamp: new Date().toISOString() },
    ];

    const previousText = post.contentText;
    await post.update({ contentText: updatedText, chatHistory: updatedHistory });

    // Create revision (user_edit because the chat iteration modifies the post)
    await this.revisionModel.create({
      postId: post.id,
      changeType: ChangeType.USER_EDIT,
      diff: { contentText: { from: previousText, to: updatedText } },
      editorUserId: userId,
    });

    // Log usage event
    await this.billing.logEvent(groupId, userId, UsageEventType.CHAT_ITERATION, post.id);

    const newIterationCount = currentIterations + 1;
    return {
      post: await this.postModel.findByPk(postId),
      iterations: { current: newIterationCount, max: maxIterations },
      agentMessage: 'Átírtam. Jobb így?',
    };
  }

  async findAllForGroup(groupId: string) {
    return this.postModel.findAll({
      where: { groupId },
      order: [['createdAt', 'DESC']],
      limit: 50,
      include: [{ model: MediaAsset, attributes: ['id', 'url', 'mimeType'] }],
    });
  }

  async findOne(id: string, groupId: string) {
    const post = await this.postModel.findOne({
      where: { id, groupId },
      include: [PostRevision],
    });
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  async update(id: string, groupId: string, dto: UpdatePostDto, userId: string) {
    const post = await this.postModel.findOne({ where: { id, groupId } });
    if (!post) throw new NotFoundException('Post not found');

    const updates: Record<string, unknown> = {};
    const diff: Record<string, { from: unknown; to: unknown }> = {};

    if (dto.contentText !== undefined && dto.contentText !== post.contentText) {
      diff.contentText = { from: post.contentText, to: dto.contentText };
      updates.contentText = dto.contentText;
    }

    if (dto.platforms?.length) {
      // For now, use the first platform (multi-platform publishing comes later)
      const newPlatform = dto.platforms[0];
      if (newPlatform !== post.platform) {
        diff.platform = { from: post.platform, to: newPlatform };
        updates.platform = newPlatform;
      }
    }

    if (dto.topic !== undefined && dto.topic !== post.topic) {
      updates.topic = dto.topic;
    }

    if (dto.angle !== undefined && dto.angle !== post.angle) {
      updates.angle = dto.angle;
    }

    if (dto.mediaAssetId !== undefined) {
      updates.mediaAssetId = dto.mediaAssetId;
    }

    if (dto.scheduledFor !== undefined) {
      updates.scheduledFor = dto.scheduledFor ? new Date(dto.scheduledFor) : null;
    }

    if (dto.status) {
      const validTransitions: Record<string, string[]> = {
        planned: ['canceled'],
        draft: ['approved', 'scheduled', 'canceled'],
        needs_review: ['approved', 'canceled'],
        approved: ['scheduled', 'canceled'],
        scheduled: ['canceled'],
      };
      const allowed = validTransitions[post.status] ?? [];
      if (!allowed.includes(dto.status)) {
        throw new BadRequestException(`Nem válthat ${post.status} → ${dto.status} státuszra.`);
      }
      updates.status = dto.status;

      // If scheduling, require scheduledFor
      if (dto.status === 'scheduled' && !dto.scheduledFor && !post.scheduledFor) {
        throw new BadRequestException('Ütemezéshez meg kell adni egy időpontot.');
      }
    }

    if (Object.keys(updates).length > 0) {
      await post.update(updates);

      // Create revision if content changed
      if (Object.keys(diff).length > 0) {
        await this.revisionModel.create({
          postId: post.id,
          changeType: ChangeType.USER_EDIT,
          diff,
          editorUserId: userId,
        });
      }

      // Log publish event when status moves to approved or scheduled
      if (dto.status === 'approved' || dto.status === 'scheduled') {
        await this.billing.logEvent(groupId, userId, UsageEventType.PUBLISH, post.id, { status: dto.status });
      }

      // Dispatch to publish queue only for scheduled posts with a scheduledFor time
      // Approved posts wait for manual scheduling or PublishScheduler cron
      if (dto.status === 'scheduled' && post.scheduledFor) {
        await this.publishDispatcher.dispatch(post.id, groupId, post.platform);
      }
    }

    return this.postModel.findByPk(id);
  }

  async delete(id: string, groupId: string) {
    const post = await this.postModel.findOne({ where: { id, groupId } });
    if (!post) throw new NotFoundException('Post not found');
    if (post.status === PostStatus.PUBLISHED) {
      throw new BadRequestException('Közzétett posztot nem lehet törölni.');
    }
    await post.destroy();
    return { deleted: true };
  }

  /**
   * Heuristic detection of the LLM refusing the request. We only check the
   * FIRST ~120 characters so we don't false-positive on legitimate posts
   * that happen to mention words like "social media posztot". The model is
   * instructed to open refusals with "Sajnos ehhez nem tudok posztot írni"
   * — we key off that.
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
}
