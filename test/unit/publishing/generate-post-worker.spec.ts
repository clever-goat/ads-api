import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { GeneratePostWorker } from '../../../src/publishing/workers/generate-post-worker';
import { Post, PostStatus } from '../../../src/posts/post.model';
import { PostRevision } from '../../../src/posts/post-revision.model';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { ContentPlan, ImageMode } from '../../../src/content-plans/content-plan.model';
import { MediaAsset } from '../../../src/media-assets/media-asset.model';
import { AiService } from '../../../src/ai/ai.service';
import { PromptBuilderService } from '../../../src/posts/prompt-builder.service';
import { MediaAssetsService } from '../../../src/media-assets/media-assets.service';
import { BillingService } from '../../../src/billing/billing.service';
import { AppLoggerService } from '../../../src/app-logger/app-logger.service';
import { LearningService } from '../../../src/analytics/learning.service';
import { NotificationsService } from '../../../src/notifications/notifications.service';
import { Group } from '../../../src/groups/group.model';
import { MediaFolder } from '../../../src/media-assets/media-folder.model';
import type { GenerateJobData } from '../../../src/publishing/generate-job.interface';

// Mock MediaFolder static methods (used inside the worker for campaign folder lookup)
jest.spyOn(MediaFolder, 'findOne').mockResolvedValue({ id: 'folder-1' } as any);

// Same pattern for Group.findByPk — the worker calls it directly on the class
// to resolve organizationId for notifications.
jest
  .spyOn(Group, 'findByPk')
  .mockResolvedValue({ id: 'group-1', organizationId: 'org-1' } as any);

describe('GeneratePostWorker', () => {
  let worker: GeneratePostWorker;

  const mockPost = {
    id: 'post-1',
    status: PostStatus.PLANNED,
    topic: 'AI trendek',
    angle: '3 tipp a hatékony automatizáláshoz',
    contentText: null,
    update: jest.fn(),
  };
  const mockBrandIdentity = {
    id: 'bi-1',
    config: { brandContext: { description: 'Test brand' } },
    oneLiner: 'We build cool stuff',
  };
  const mockContentPlan = {
    id: 'plan-1',
    name: 'Test Campaign',
    imageMode: ImageMode.NONE,
    imageFolderIds: null,
    rules: { topics: [{ name: 'AI', weight: 50 }] },
  };

  const mockPostModel = { findByPk: jest.fn(), findOne: jest.fn() };
  const mockRevisionModel = { create: jest.fn() };
  const mockBiModel = { findByPk: jest.fn() };
  const mockPlanModel = { findByPk: jest.fn() };
  const mockMediaAssetModel = { findAll: jest.fn() };
  const mockAiService = { generateText: jest.fn() };
  const mockPromptBuilder = { buildSystemPrompt: jest.fn().mockReturnValue('system prompt') };
  const mockMediaAssets = { generateImage: jest.fn() };
  const mockBilling = { logEvent: jest.fn() };
  const mockAppLogger = { log: jest.fn() };
  const mockLearning = { getExamplesForGeneration: jest.fn().mockResolvedValue([]) };
  const mockNotifications = { send: jest.fn().mockResolvedValue(undefined) };

  const jobData: GenerateJobData = {
    postId: 'post-1',
    groupId: 'group-1',
    contentPlanId: 'plan-1',
    brandIdentityId: 'bi-1',
    platform: 'facebook',
    scheduledFor: '2026-06-15T10:00:00Z',
    userId: 'user-1',
  };

  const fakeJob = (overrides: Partial<GenerateJobData> = {}) =>
    ({ data: { ...jobData, ...overrides }, attemptsMade: 0, opts: { attempts: 3 } }) as any;

  beforeEach(async () => {
    jest.clearAllMocks();

    mockPostModel.findByPk.mockResolvedValue({ ...mockPost, update: jest.fn() });
    mockBiModel.findByPk.mockResolvedValue(mockBrandIdentity);
    mockPlanModel.findByPk.mockResolvedValue({ ...mockContentPlan });
    mockAiService.generateText.mockResolvedValue('Generated post text.');
    mockRevisionModel.create.mockResolvedValue({});
    mockBilling.logEvent.mockResolvedValue(undefined);
    mockAppLogger.log.mockReturnValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        GeneratePostWorker,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(PostRevision), useValue: mockRevisionModel },
        { provide: getModelToken(BrandIdentity), useValue: mockBiModel },
        { provide: getModelToken(ContentPlan), useValue: mockPlanModel },
        { provide: getModelToken(MediaAsset), useValue: mockMediaAssetModel },
        { provide: AiService, useValue: mockAiService },
        { provide: PromptBuilderService, useValue: mockPromptBuilder },
        { provide: MediaAssetsService, useValue: mockMediaAssets },
        { provide: BillingService, useValue: mockBilling },
        { provide: AppLoggerService, useValue: mockAppLogger },
        { provide: LearningService, useValue: mockLearning },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    worker = module.get(GeneratePostWorker);
  });

  it('generates text and updates post to needs_review', async () => {
    const post = { ...mockPost, update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);

    await worker.process(fakeJob());

    expect(mockAiService.generateText).toHaveBeenCalled();
    expect(post.update).toHaveBeenCalledWith(
      expect.objectContaining({
        contentText: 'Generated post text.',
        status: PostStatus.NEEDS_REVIEW,
      }),
    );
  });

  it('uses topic+angle for the prompt when available', async () => {
    const post = { ...mockPost, topic: 'AI trendek', angle: '3 tipp', update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);

    await worker.process(fakeJob());

    const userPrompt = mockAiService.generateText.mock.calls[0][1] as string;
    expect(userPrompt).toContain('AI trendek');
    expect(userPrompt).toContain('3 tipp');
  });

  it('falls back to rules.topics when no topic/angle', async () => {
    const post = { ...mockPost, topic: null, angle: null, update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);

    await worker.process(fakeJob());

    const userPrompt = mockAiService.generateText.mock.calls[0][1] as string;
    expect(userPrompt).toContain('AI');
  });

  it('skips already non-planned posts', async () => {
    mockPostModel.findByPk.mockResolvedValue({ ...mockPost, status: PostStatus.NEEDS_REVIEW });

    const result = await worker.process(fakeJob());

    expect(result).toEqual({ postId: 'post-1', skipped: true });
    expect(mockAiService.generateText).not.toHaveBeenCalled();
  });

  it('throws when post not found', async () => {
    mockPostModel.findByPk.mockResolvedValue(null);

    await expect(worker.process(fakeJob())).rejects.toThrow('Post post-1 not found');
  });

  it('creates a revision after generation', async () => {
    const post = { ...mockPost, update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);

    await worker.process(fakeJob());

    expect(mockRevisionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        postId: 'post-1',
        changeType: 'generated',
      }),
    );
  });

  it('logs a usage event', async () => {
    const post = { ...mockPost, update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);

    await worker.process(fakeJob());

    expect(mockBilling.logEvent).toHaveBeenCalledWith(
      'group-1', 'user-1', 'generation', 'post-1',
      expect.objectContaining({ platform: 'facebook' }),
    );
  });

  // ── imageMode tests ──

  it('does not attach image when imageMode=none', async () => {
    const post = { ...mockPost, update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);
    mockPlanModel.findByPk.mockResolvedValue({ ...mockContentPlan, imageMode: ImageMode.NONE });

    await worker.process(fakeJob());

    expect(mockMediaAssets.generateImage).not.toHaveBeenCalled();
    expect(post.update).toHaveBeenCalledWith(
      expect.not.objectContaining({ mediaAssetId: expect.anything() }),
    );
  });

  it('generates AI image when imageMode=ai', async () => {
    const post = { ...mockPost, update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);
    mockPlanModel.findByPk.mockResolvedValue({ ...mockContentPlan, imageMode: ImageMode.AI });
    mockMediaAssets.generateImage.mockResolvedValue({ id: 'media-1' });

    await worker.process(fakeJob());

    expect(mockMediaAssets.generateImage).toHaveBeenCalledWith(
      'group-1',
      expect.objectContaining({ postContent: 'Generated post text.' }),
      'user-1',
    );
    expect(post.update).toHaveBeenCalledWith(
      expect.objectContaining({ mediaAssetId: 'media-1' }),
    );
  });

  it('picks random image when imageMode=random_from_folders', async () => {
    const post = { ...mockPost, update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);
    mockPlanModel.findByPk.mockResolvedValue({
      ...mockContentPlan,
      imageMode: ImageMode.RANDOM_FROM_FOLDERS,
      imageFolderIds: ['folder-a', 'folder-b'],
    });
    mockPostModel.findOne.mockResolvedValue(null); // no previous post with image
    mockMediaAssetModel.findAll.mockResolvedValue([
      { id: 'img-1' },
      { id: 'img-2' },
      { id: 'img-3' },
    ]);

    await worker.process(fakeJob());

    expect(mockMediaAssetModel.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          groupId: 'group-1',
          folderId: ['folder-a', 'folder-b'],
        }),
      }),
    );
    expect(post.update).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaAssetId: expect.stringMatching(/^img-/),
      }),
    );
  });

  it('does not block text generation when image fails', async () => {
    const post = { ...mockPost, update: jest.fn() };
    mockPostModel.findByPk.mockResolvedValue(post);
    mockPlanModel.findByPk.mockResolvedValue({ ...mockContentPlan, imageMode: ImageMode.AI });
    mockMediaAssets.generateImage.mockRejectedValue(new Error('DALL-E down'));

    await worker.process(fakeJob());

    // Text should still be generated and saved
    expect(post.update).toHaveBeenCalledWith(
      expect.objectContaining({
        contentText: 'Generated post text.',
        status: PostStatus.NEEDS_REVIEW,
      }),
    );
  });

  describe('AI rejection handling', () => {
    it('retries with a simpler prompt when the first attempt is a refusal', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockAiService.generateText
        .mockResolvedValueOnce('Sajnos ehhez nem tudok posztot írni')
        .mockResolvedValueOnce('Accepted content on retry.');

      await worker.process(fakeJob());

      expect(mockAiService.generateText).toHaveBeenCalledTimes(2);
      expect(post.update).toHaveBeenCalledWith(
        expect.objectContaining({ contentText: 'Accepted content on retry.' }),
      );
    });

    it('leaves the post as planned if the retry is also a refusal', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockAiService.generateText
        .mockResolvedValueOnce('Sajnos ehhez nem tudok posztot')
        .mockResolvedValueOnce('Sajnos ez nem poszt téma');

      const result = await worker.process(fakeJob());

      expect(result).toEqual({
        postId: 'post-1',
        skipped: true,
        reason: 'ai_rejection',
      });
      expect(post.update).not.toHaveBeenCalled();
    });
  });

  describe('autopilot mode', () => {
    it('writes an APPROVAL_EVENT revision and jumps straight to SCHEDULED', async () => {
      const post = {
        ...mockPost,
        scheduledFor: new Date('2026-06-15T10:00:00Z'),
        update: jest.fn(),
      };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockPlanModel.findByPk.mockResolvedValue({
        ...mockContentPlan,
        publishMode: 'autopilot',
      });

      await worker.process(fakeJob());

      expect(post.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: PostStatus.SCHEDULED }),
      );
      // First revision: generated, second: APPROVAL_EVENT (autopilot)
      const revCalls = mockRevisionModel.create.mock.calls.map((c) => c[0]);
      const approvalRev = revCalls.find((r: any) => r.changeType === 'approval_event');
      expect(approvalRev).toBeDefined();
      expect(approvalRev.diff).toMatchObject({ cascade: 'autopilot_auto_scheduled' });
    });

    it('logs usage with autoScheduled=true when autopilot writes to scheduled', async () => {
      const post = {
        ...mockPost,
        scheduledFor: new Date('2026-06-15T10:00:00Z'),
        update: jest.fn(),
      };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockPlanModel.findByPk.mockResolvedValue({
        ...mockContentPlan,
        publishMode: 'autopilot',
      });

      await worker.process(fakeJob());

      expect(mockBilling.logEvent).toHaveBeenCalledWith(
        'group-1',
        'user-1',
        'generation',
        'post-1',
        expect.objectContaining({
          source: 'autopilot_batch',
          autoScheduled: true,
        }),
      );
    });

    it('falls back to needs_review when autopilot has no scheduledFor on the post', async () => {
      const post = { ...mockPost, scheduledFor: null, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockPlanModel.findByPk.mockResolvedValue({
        ...mockContentPlan,
        publishMode: 'autopilot',
      });

      await worker.process(fakeJob());

      expect(post.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: PostStatus.NEEDS_REVIEW }),
      );
    });
  });

  describe('notifications', () => {
    it('sends POST_NEEDS_REVIEW when status goes to needs_review', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);

      await worker.process(fakeJob());
      // Let fire-and-forget promises settle
      await new Promise((r) => setImmediate(r));

      expect(mockNotifications.send).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'post_needs_review',
          bodyKey: 'post_needs_review.body',
        }),
      );
    });

    it('sends POST_AUTO_SCHEDULED when autopilot lands a post in scheduled', async () => {
      const post = {
        ...mockPost,
        scheduledFor: new Date('2026-06-15T10:00:00Z'),
        update: jest.fn(),
      };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockPlanModel.findByPk.mockResolvedValue({
        ...mockContentPlan,
        publishMode: 'autopilot',
      });

      await worker.process(fakeJob());
      await new Promise((r) => setImmediate(r));

      expect(mockNotifications.send).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'post_auto_scheduled',
        }),
      );
    });

    it('swallows notification errors without failing the job', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockNotifications.send.mockRejectedValueOnce(new Error('notifications down'));

      // Should complete normally despite the notification error
      await expect(worker.process(fakeJob())).resolves.toBeDefined();
    });
  });

  describe('image strategies — edge cases', () => {
    it('returns null when random_from_folders has no folder ids configured', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockPlanModel.findByPk.mockResolvedValue({
        ...mockContentPlan,
        imageMode: ImageMode.RANDOM_FROM_FOLDERS,
        imageFolderIds: null,
      });

      await worker.process(fakeJob());

      expect(mockMediaAssetModel.findAll).not.toHaveBeenCalled();
      expect(post.update).toHaveBeenCalledWith(
        expect.not.objectContaining({ mediaAssetId: expect.anything() }),
      );
    });

    it('returns null when the configured folders are empty', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockPlanModel.findByPk.mockResolvedValue({
        ...mockContentPlan,
        imageMode: ImageMode.RANDOM_FROM_FOLDERS,
        imageFolderIds: ['folder-a'],
      });
      mockPostModel.findOne.mockResolvedValue(null);
      mockMediaAssetModel.findAll.mockResolvedValue([]);

      await worker.process(fakeJob());
      expect(post.update).toHaveBeenCalledWith(
        expect.not.objectContaining({ mediaAssetId: expect.anything() }),
      );
    });

    it('avoids immediate repeat — excludes last-used image when picking random', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockPlanModel.findByPk.mockResolvedValue({
        ...mockContentPlan,
        imageMode: ImageMode.RANDOM_FROM_FOLDERS,
        imageFolderIds: ['folder-a'],
      });
      mockPostModel.findOne.mockResolvedValue({ mediaAssetId: 'img-1' }); // last-used
      mockMediaAssetModel.findAll.mockResolvedValue([{ id: 'img-1' }, { id: 'img-2' }]);

      await worker.process(fakeJob());

      // Should pick img-2 (img-1 was excluded)
      expect(post.update).toHaveBeenCalledWith(
        expect.objectContaining({ mediaAssetId: 'img-2' }),
      );
    });

    it('picks from the whole pool when the last-used image is the only asset', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockPlanModel.findByPk.mockResolvedValue({
        ...mockContentPlan,
        imageMode: ImageMode.RANDOM_FROM_FOLDERS,
        imageFolderIds: ['folder-a'],
      });
      mockPostModel.findOne.mockResolvedValue({ mediaAssetId: 'only' });
      mockMediaAssetModel.findAll.mockResolvedValue([{ id: 'only' }]);

      await worker.process(fakeJob());
      expect(post.update).toHaveBeenCalledWith(
        expect.objectContaining({ mediaAssetId: 'only' }),
      );
    });
  });

  describe('learning loop integration', () => {
    it('injects top-performing historical examples into the prompt context', async () => {
      const post = { ...mockPost, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockLearning.getExamplesForGeneration.mockResolvedValueOnce([
        {
          postId: 'ex-1',
          platform: 'facebook',
          contentText: 'High-performer post',
          engagementRate: 5.5,
          impressions: 1200,
          publishedAt: '2026-04-10',
        },
      ]);

      await worker.process(fakeJob());

      // The prompt builder is invoked with a config that contains learning examples
      const configArg = mockPromptBuilder.buildSystemPrompt.mock.calls[0][0] as any;
      expect(configArg.examplePosts[0].note).toMatch(/engagement/);
    });
  });

  describe('onFailed', () => {
    it('logs a failure entry on worker failure without throwing', () => {
      const job = { data: jobData, attemptsMade: 1, opts: { attempts: 3 } } as any;
      worker.onFailed(job, new Error('something exploded'));
      expect(mockAppLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'generate_post_failed',
          level: 'error',
          data: expect.objectContaining({ error: 'something exploded' }),
        }),
      );
    });
  });
});
