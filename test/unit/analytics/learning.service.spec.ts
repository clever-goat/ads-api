import { Test } from '@nestjs/testing';
import { getConnectionToken, getModelToken } from '@nestjs/sequelize';
import { LearningService } from '../../../src/analytics/learning.service';
import { Post } from '../../../src/posts/post.model';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import {
  LEARNING_ACTIVE_THRESHOLD,
  LEARNING_PRELIMINARY_THRESHOLD,
  LEARNING_RULES_THRESHOLD,
} from '../../../src/analytics/learning.constants';

describe('LearningService', () => {
  let service: LearningService;
  const mockPostModel = { update: jest.fn() };
  const mockBiModel = { findOne: jest.fn() };
  const mockSequelize = { query: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        LearningService,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(BrandIdentity), useValue: mockBiModel },
        { provide: getConnectionToken(), useValue: mockSequelize },
      ],
    }).compile();

    service = module.get(LearningService);
  });

  /**
   * Helper: set the two `sequelize.query` mock responses in order —
   * the service calls countLearningCandidates first, then getTopExamples.
   */
  function mockQueryResponses(countRow: number, topExamples: unknown[]) {
    mockSequelize.query
      .mockResolvedValueOnce([{ count: countRow }])
      .mockResolvedValueOnce(topExamples);
  }

  describe('resolvePhase (through getState)', () => {
    it('returns disabled when the brand identity opts out', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: false });
      mockQueryResponses(100, []);
      const state = await service.getState('grp-1');
      expect(state.phase).toBe('disabled');
      expect(state.enabled).toBe(false);
    });

    it('defaults to enabled when no brand identity row is found (safe default)', async () => {
      mockBiModel.findOne.mockResolvedValue(null);
      mockQueryResponses(0, []);
      const state = await service.getState('grp-1');
      expect(state.enabled).toBe(true);
      expect(state.phase).toBe('collecting');
    });

    it('returns "collecting" below the preliminary threshold', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: true });
      mockQueryResponses(LEARNING_PRELIMINARY_THRESHOLD - 1, []);
      const state = await service.getState('grp-1');
      expect(state.phase).toBe('collecting');
    });

    it('returns "preliminary" between thresholds', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: true });
      mockQueryResponses(LEARNING_PRELIMINARY_THRESHOLD, []);
      const state = await service.getState('grp-1');
      expect(state.phase).toBe('preliminary');
    });

    it('returns "active" at the active threshold', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: true });
      mockQueryResponses(LEARNING_ACTIVE_THRESHOLD, []);
      const state = await service.getState('grp-1');
      expect(state.phase).toBe('active');
    });

    it('returns "rules" at or above the rules threshold', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: true });
      mockQueryResponses(LEARNING_RULES_THRESHOLD, []);
      const state = await service.getState('grp-1');
      expect(state.phase).toBe('rules');
    });

    it('includes the threshold constants in the response (UI renders progress bar off these)', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: true });
      mockQueryResponses(5, []);
      const state = await service.getState('grp-1');
      expect(state.thresholds).toEqual({
        preliminary: LEARNING_PRELIMINARY_THRESHOLD,
        active: LEARNING_ACTIVE_THRESHOLD,
        rules: LEARNING_RULES_THRESHOLD,
      });
    });
  });

  describe('getExamplesForGeneration', () => {
    it('returns [] while the loop is still in collecting phase', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: true });
      mockQueryResponses(LEARNING_PRELIMINARY_THRESHOLD - 1, []);
      const examples = await service.getExamplesForGeneration('grp-1', 'facebook');
      expect(examples).toEqual([]);
    });

    it('returns [] in preliminary phase — early signal, not yet prompt-worthy', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: true });
      mockQueryResponses(LEARNING_PRELIMINARY_THRESHOLD, []);
      const examples = await service.getExamplesForGeneration('grp-1', 'facebook');
      expect(examples).toEqual([]);
    });

    it('returns the examples once the loop is active', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: true });
      mockQueryResponses(LEARNING_ACTIVE_THRESHOLD, [
        {
          post_id: 'p-1',
          platform: 'facebook',
          content_text: 'Top performer',
          published_at: new Date('2026-04-10T00:00:00Z'),
          engagement_rate: '5.5',
          impressions: 1000,
        },
      ]);
      const examples = await service.getExamplesForGeneration('grp-1', 'facebook');
      expect(examples).toHaveLength(1);
      expect(examples[0]).toMatchObject({
        postId: 'p-1',
        platform: 'facebook',
        engagementRate: 5.5,
        impressions: 1000,
      });
    });

    it('returns [] when the brand has disabled learning even at high volume', async () => {
      mockBiModel.findOne.mockResolvedValue({ learningEnabled: false });
      mockQueryResponses(LEARNING_RULES_THRESHOLD, [
        {
          post_id: 'p1',
          platform: 'facebook',
          content_text: 'x',
          published_at: new Date('2026-04-01T00:00:00Z'),
          engagement_rate: '4.2',
          impressions: 500,
        },
      ]);
      const examples = await service.getExamplesForGeneration('grp-1', 'facebook');
      expect(examples).toEqual([]);
    });
  });

  describe('getTopExamples', () => {
    it('maps rows, coerces types, and falls back to empty string on null content', async () => {
      mockSequelize.query.mockResolvedValue([
        {
          post_id: 'p1',
          platform: 'facebook',
          content_text: null,
          published_at: new Date('2026-04-01T00:00:00Z'),
          engagement_rate: null,
          impressions: 500,
        },
      ]);
      const result = await service.getTopExamples('grp-1');
      expect(result[0]).toEqual({
        postId: 'p1',
        platform: 'facebook',
        contentText: '',
        publishedAt: '2026-04-01T00:00:00.000Z',
        engagementRate: 0,
        impressions: 500,
      });
    });

    it('passes the platform replacement when narrowed to a platform', async () => {
      mockSequelize.query.mockResolvedValue([]);
      await service.getTopExamples('grp-1', 'linkedin');
      const call = mockSequelize.query.mock.calls[0];
      expect(call[1].replacements).toMatchObject({
        groupId: 'grp-1',
        platform: 'linkedin',
      });
    });
  });

  describe('setPostExcluded', () => {
    it('scopes the update to both postId and groupId (no cross-org writes)', async () => {
      mockPostModel.update.mockResolvedValue([1]);
      await service.setPostExcluded('p-1', 'grp-1', true);

      expect(mockPostModel.update).toHaveBeenCalledWith(
        { excludedFromLearning: true },
        { where: { id: 'p-1', groupId: 'grp-1' } },
      );
    });

    it('can also flip back to included', async () => {
      mockPostModel.update.mockResolvedValue([1]);
      await service.setPostExcluded('p-1', 'grp-1', false);
      expect(mockPostModel.update).toHaveBeenCalledWith(
        { excludedFromLearning: false },
        expect.any(Object),
      );
    });
  });
});
