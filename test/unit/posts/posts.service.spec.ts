import { Test } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { PostsService } from '../../../src/posts/posts.service';
import { Post } from '../../../src/posts/post.model';
import { PostRevision } from '../../../src/posts/post-revision.model';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { ContentPlan } from '../../../src/content-plans/content-plan.model';
import { AiService } from '../../../src/ai/ai.service';
import { PromptBuilderService } from '../../../src/posts/prompt-builder.service';
import { BillingService } from '../../../src/billing/billing.service';
import { PublishDispatcher } from '../../../src/publishing/publish-dispatcher.service';
import { LearningService } from '../../../src/analytics/learning.service';
import { ContentModerationService } from '../../../src/ai/content-moderation.service';

describe('PostsService', () => {
  let service: PostsService;
  let mockAiService: { generateText: jest.Mock; generateWithMessages: jest.Mock };
  let mockBillingService: { checkCanGenerate: jest.Mock; logEvent: jest.Mock; getMaxIterations: jest.Mock };
  const mockPublishDispatcher = { dispatch: jest.fn().mockResolvedValue(undefined) };

  const mockPostModel = { create: jest.fn(), findOne: jest.fn(), findAll: jest.fn(), findByPk: jest.fn(), count: jest.fn() };
  const mockRevisionModel = { create: jest.fn() };
  const mockBrandIdentityModel = { findOne: jest.fn(), findByPk: jest.fn() };
  const mockContentPlanModel = { findOne: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAiService = { generateText: jest.fn(), generateWithMessages: jest.fn() };
    mockBillingService = {
      checkCanGenerate: jest.fn().mockResolvedValue(undefined),
      logEvent: jest.fn().mockResolvedValue(undefined),
      getMaxIterations: jest.fn().mockResolvedValue(10),
    };

    const module = await Test.createTestingModule({
      providers: [
        PostsService,
        PromptBuilderService,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(PostRevision), useValue: mockRevisionModel },
        { provide: getModelToken(BrandIdentity), useValue: mockBrandIdentityModel },
        { provide: getModelToken(ContentPlan), useValue: mockContentPlanModel },
        { provide: AiService, useValue: mockAiService },
        { provide: BillingService, useValue: mockBillingService },
        { provide: PublishDispatcher, useValue: mockPublishDispatcher },
        {
          provide: LearningService,
          useValue: {
            // Return no learning examples by default so the generation prompt
            // falls back to the brand identity's baseline examples.
            getExamplesForGeneration: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: ContentModerationService,
          useValue: {
            assertInputSafe: jest.fn().mockResolvedValue({ flagged: false, blocked: false }),
            check: jest.fn().mockResolvedValue({ flagged: false, blocked: false }),
          },
        },
      ],
    }).compile();

    service = module.get(PostsService);
  });

  describe('generate', () => {
    const dto = {
      mode: 'classic' as const,
      contentPlanId: 'cp-1',
      platform: 'linkedin',
      prompt: 'Write a post about the product launch',
    };

    beforeEach(() => {
      mockContentPlanModel.findOne.mockResolvedValue({ id: 'cp-1', brandIdentityId: 'bi-1', groupId: 'grp-1' });
      mockBrandIdentityModel.findOne.mockResolvedValue({
        id: 'bi-1', oneLiner: 'Test brand', config: { toneProfile: { humor: 50 } },
      });
      mockPostModel.create.mockImplementation(async (data) => ({ id: 'post-1', ...data }));
      mockRevisionModel.create.mockResolvedValue({ id: 'rev-1' });
    });

    it('generates a post and creates revision', async () => {
      mockAiService.generateText.mockResolvedValue('Generated post content here');

      const result = await service.generate('grp-1', dto, 'user-1');

      expect(result.post).toBeDefined();
      expect(result.post!.contentText).toBe('Generated post content here');
      expect(result.post!.status).toBe('draft');
      expect(result.post!.platform).toBe('linkedin');
      expect(mockRevisionModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ changeType: 'generated' }),
      );
    });

    it('throws if content plan not found', async () => {
      mockContentPlanModel.findOne.mockResolvedValue(null);

      await expect(service.generate('grp-1', dto, 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('throws if AI returns null', async () => {
      mockAiService.generateText.mockResolvedValue(null);

      await expect(service.generate('grp-1', dto, 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('throws if rate limit exceeded', async () => {
      mockPostModel.count.mockResolvedValue(5); // At limit

      await expect(service.generate('grp-1', dto, 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('classic mode has no chatHistory', async () => {
      mockAiService.generateText.mockResolvedValue('Post text');

      const result = await service.generate('grp-1', dto, 'user-1');

      expect(result.post!.chatHistory).toBeNull();
      expect(result.agentMessage).toBeUndefined();
    });

    it('chat mode has chatHistory and agentMessage', async () => {
      mockAiService.generateText.mockResolvedValue('Post text');

      const result = await service.generate('grp-1', { ...dto, mode: 'chat' }, 'user-1');

      expect(result.post!.chatHistory).toHaveLength(2);
      expect(result.agentMessage).toBeDefined();
    });
  });

  describe('chat', () => {
    it('iterates on existing post with chat history', async () => {
      const existingPost = {
        id: 'post-1',
        groupId: 'grp-1',
        brandIdentityId: 'bi-1',
        platform: 'linkedin',
        status: 'draft',
        contentText: 'Original text',
        chatHistory: [
          { role: 'user', content: 'My topic' },
          { role: 'agent', content: 'Original text' },
        ],
        update: jest.fn(),
      };
      mockPostModel.findOne.mockResolvedValue(existingPost);
      mockPostModel.findByPk.mockResolvedValue({ ...existingPost, contentText: 'Updated text' });
      mockBrandIdentityModel.findByPk.mockResolvedValue({
        id: 'bi-1', oneLiner: 'Test', config: {},
      });
      mockAiService.generateWithMessages.mockResolvedValue('Updated text');
      mockRevisionModel.create.mockResolvedValue({});

      const result = await service.chat('post-1', 'grp-1', { message: 'Make it shorter' }, 'user-1');

      expect(mockAiService.generateWithMessages).toHaveBeenCalled();
      expect(existingPost.update).toHaveBeenCalledWith(
        expect.objectContaining({ contentText: 'Updated text' }),
      );
      expect(mockRevisionModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ changeType: 'user_edit' }),
      );
    });

    it('throws if post is not draft', async () => {
      mockPostModel.findOne.mockResolvedValue({ id: 'post-1', status: 'approved' });

      await expect(service.chat('post-1', 'grp-1', { message: 'test' }, 'user-1'))
        .rejects.toThrow(BadRequestException);
    });

    it('logs a chat_iteration usage event via billing', async () => {
      const existingPost = {
        id: 'post-1', groupId: 'grp-1', brandIdentityId: 'bi-1',
        platform: 'linkedin', status: 'draft', contentText: 'Original',
        chatHistory: [{ role: 'user', content: 'Topic' }, { role: 'agent', content: 'Original' }],
        update: jest.fn(),
      };
      mockPostModel.findOne.mockResolvedValue(existingPost);
      mockPostModel.findByPk.mockResolvedValue({ ...existingPost, contentText: 'New' });
      mockBrandIdentityModel.findByPk.mockResolvedValue({ id: 'bi-1', oneLiner: 'Test', config: {} });
      mockAiService.generateWithMessages.mockResolvedValue('New');
      mockRevisionModel.create.mockResolvedValue({});

      await service.chat('post-1', 'grp-1', { message: 'Shorter' }, 'user-1');

      expect(mockBillingService.logEvent).toHaveBeenCalledWith(
        'grp-1', 'user-1', 'chat_iteration', 'post-1',
      );
    });
  });

  describe('billing integration', () => {
    it('calls billing.checkCanGenerate before generating', async () => {
      const dto = { mode: 'chat' as const, contentPlanId: 'cp-1', platform: 'linkedin', prompt: 'Test' };
      mockContentPlanModel.findOne.mockResolvedValue({ id: 'cp-1', brandIdentityId: 'bi-1', groupId: 'grp-1' });
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1', oneLiner: 'Test', config: {} });
      mockPostModel.create.mockImplementation(async (data) => ({ id: 'post-1', ...data }));
      mockRevisionModel.create.mockResolvedValue({});
      mockAiService.generateText.mockResolvedValue('Generated post text');

      await service.generate('grp-1', dto as any, 'user-1');

      expect(mockBillingService.checkCanGenerate).toHaveBeenCalledWith('grp-1');
      expect(mockBillingService.logEvent).toHaveBeenCalledWith(
        'grp-1', 'user-1', 'generation', 'post-1',
        expect.objectContaining({ platform: 'linkedin' }),
      );
    });

    it('throws when billing rejects generation', async () => {
      mockBillingService.checkCanGenerate.mockRejectedValue(
        new BadRequestException('Elérted a napi generálási limitedet'),
      );

      const dto = { mode: 'chat' as const, contentPlanId: 'cp-1', platform: 'linkedin', prompt: 'Test' };
      mockContentPlanModel.findOne.mockResolvedValue({ id: 'cp-1', brandIdentityId: 'bi-1', groupId: 'grp-1' });
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1', oneLiner: 'Test', config: {} });

      await expect(service.generate('grp-1', dto as any, 'user-1'))
        .rejects.toThrow('napi generálási limitedet');
    });

    it('does not log event on AI rejection', async () => {
      const dto = { mode: 'chat' as const, contentPlanId: 'cp-1', platform: 'linkedin', prompt: 'Test' };
      mockContentPlanModel.findOne.mockResolvedValue({ id: 'cp-1', brandIdentityId: 'bi-1', groupId: 'grp-1' });
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1', oneLiner: 'Test', config: {} });
      // Refusal detection keys off a narrow set of opener phrases — match one
      // exactly so we exercise the `rejected: true` branch.
      mockAiService.generateText.mockResolvedValue(
        'Sajnos ehhez nem tudok posztot írni — adj meg egy konkrét témát.',
      );

      const result = await service.generate('grp-1', dto as any, 'user-1');

      expect(result.rejected).toBe(true);
      expect(mockBillingService.logEvent).not.toHaveBeenCalled();
    });
  });

  describe('findAllForGroup', () => {
    it('returns posts for group', async () => {
      const posts = [{ id: 'p1' }, { id: 'p2' }];
      mockPostModel.findAll.mockResolvedValue(posts);

      const result = await service.findAllForGroup('grp-1');

      expect(result).toEqual(posts);
      expect(mockPostModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ where: { groupId: 'grp-1' } }),
      );
    });
  });

  describe('findOne', () => {
    it('returns post with revisions', async () => {
      const post = { id: 'p1', revisions: [] };
      mockPostModel.findOne.mockResolvedValue(post);

      const result = await service.findOne('p1', 'grp-1');
      expect(result).toEqual(post);
    });

    it('throws NotFoundException when post not found', async () => {
      mockPostModel.findOne.mockResolvedValue(null);

      await expect(service.findOne('p1', 'grp-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    const makePost = (overrides = {}) => ({
      id: 'p1',
      groupId: 'grp-1',
      status: 'draft',
      contentText: 'Original',
      platform: 'facebook',
      topic: null,
      angle: null,
      scheduledFor: null,
      brandIdentityId: 'bi-1',
      update: jest.fn(),
      ...overrides,
    });

    it('updates content text and creates revision', async () => {
      const post = makePost();
      mockPostModel.findOne.mockResolvedValue(post);
      mockPostModel.findByPk.mockResolvedValue({ ...post, contentText: 'Updated' });
      mockRevisionModel.create.mockResolvedValue({});

      await service.update('p1', 'grp-1', { contentText: 'Updated' }, 'user-1');

      expect(post.update).toHaveBeenCalledWith(expect.objectContaining({ contentText: 'Updated' }));
      expect(mockRevisionModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          changeType: 'user_edit',
          diff: { contentText: { from: 'Original', to: 'Updated' } },
        }),
      );
    });

    it('updates topic and angle for planned posts', async () => {
      const post = makePost({ status: 'planned' });
      mockPostModel.findOne.mockResolvedValue(post);
      mockPostModel.findByPk.mockResolvedValue(post);

      await service.update('p1', 'grp-1', { topic: 'New topic', angle: 'New angle' }, 'user-1');

      expect(post.update).toHaveBeenCalledWith(expect.objectContaining({
        topic: 'New topic',
        angle: 'New angle',
      }));
    });

    it('updates scheduledFor', async () => {
      const post = makePost();
      mockPostModel.findOne.mockResolvedValue(post);
      mockPostModel.findByPk.mockResolvedValue(post);

      await service.update('p1', 'grp-1', { scheduledFor: '2026-06-10T10:00:00Z' }, 'user-1');

      expect(post.update).toHaveBeenCalledWith(expect.objectContaining({
        scheduledFor: new Date('2026-06-10T10:00:00Z'),
      }));
    });

    it('allows valid status transitions', async () => {
      const post = makePost({ status: 'needs_review' });
      mockPostModel.findOne.mockResolvedValue(post);
      mockPostModel.findByPk.mockResolvedValue(post);

      await service.update('p1', 'grp-1', { status: 'approved' }, 'user-1');

      expect(post.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved' }));
      // Approved does NOT dispatch to publish queue — only scheduled does
      expect(mockPublishDispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('dispatches to publish queue when status changes to scheduled', async () => {
      const post = makePost({ status: 'approved', scheduledFor: new Date('2026-06-10T10:00:00Z') });
      mockPostModel.findOne.mockResolvedValue(post);
      mockPostModel.findByPk.mockResolvedValue(post);

      await service.update('p1', 'grp-1', { status: 'scheduled' }, 'user-1');

      expect(post.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'scheduled' }));
      expect(mockPublishDispatcher.dispatch).toHaveBeenCalledWith('p1', 'grp-1', 'facebook');
    });

    it('rejects invalid status transitions', async () => {
      const post = makePost({ status: 'published' });
      mockPostModel.findOne.mockResolvedValue(post);

      await expect(service.update('p1', 'grp-1', { status: 'draft' }, 'user-1'))
        .rejects.toThrow(BadRequestException);
    });

    it('allows planned → canceled', async () => {
      const post = makePost({ status: 'planned' });
      mockPostModel.findOne.mockResolvedValue(post);
      mockPostModel.findByPk.mockResolvedValue(post);

      await service.update('p1', 'grp-1', { status: 'canceled' }, 'user-1');

      expect(post.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled' }));
    });

    it('throws when scheduling without date', async () => {
      const post = makePost({ status: 'draft', scheduledFor: null });
      mockPostModel.findOne.mockResolvedValue(post);

      await expect(service.update('p1', 'grp-1', { status: 'scheduled' }, 'user-1'))
        .rejects.toThrow('Ütemezéshez');
    });

    it('throws NotFoundException for missing post', async () => {
      mockPostModel.findOne.mockResolvedValue(null);

      await expect(service.update('p1', 'grp-1', { contentText: 'x' }, 'user-1'))
        .rejects.toThrow(NotFoundException);
    });

    it('does nothing when no changes', async () => {
      const post = makePost();
      mockPostModel.findOne.mockResolvedValue(post);
      mockPostModel.findByPk.mockResolvedValue(post);

      await service.update('p1', 'grp-1', { contentText: 'Original' }, 'user-1');

      expect(post.update).not.toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    it('deletes non-published post', async () => {
      const post = { id: 'p1', status: 'draft', destroy: jest.fn() };
      mockPostModel.findOne.mockResolvedValue(post);

      const result = await service.delete('p1', 'grp-1');

      expect(post.destroy).toHaveBeenCalled();
      expect(result).toEqual({ deleted: true });
    });

    it('throws when deleting published post', async () => {
      const post = { id: 'p1', status: 'published' };
      mockPostModel.findOne.mockResolvedValue(post);

      await expect(service.delete('p1', 'grp-1')).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException for missing post', async () => {
      mockPostModel.findOne.mockResolvedValue(null);

      await expect(service.delete('p1', 'grp-1')).rejects.toThrow(NotFoundException);
    });
  });
});
