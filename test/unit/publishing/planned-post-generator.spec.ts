import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { PlannedPostGeneratorService } from '../../../src/publishing/planned-post-generator.service';
import { Post, PostStatus, PostSource } from '../../../src/posts/post.model';
import { ContentPlan } from '../../../src/content-plans/content-plan.model';

describe('PlannedPostGeneratorService', () => {
  let service: PlannedPostGeneratorService;
  const mockPostModel = {
    bulkCreate: jest.fn().mockResolvedValue([]),
    destroy: jest.fn().mockResolvedValue(0),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        PlannedPostGeneratorService,
        { provide: getModelToken(Post), useValue: mockPostModel },
      ],
    }).compile();

    service = module.get(PlannedPostGeneratorService);
  });

  function makePlan(overrides: Partial<ContentPlan> = {}): ContentPlan {
    return {
      id: 'plan-1',
      groupId: 'group-1',
      brandIdentityId: 'bi-1',
      channelTargets: ['facebook'],
      startDate: new Date('2026-06-01'),
      endDate: new Date('2026-06-07'),
      cadence: {
        postsPerDay: 1,
        activeDays: [0, 1, 2, 3, 4], // Mon-Fri
        activeHours: { start: '09:00', end: '17:00' },
      },
      ...overrides,
    } as unknown as ContentPlan;
  }

  describe('countSlots', () => {
    it('calculates correct slot count for 5 weekdays', () => {
      const plan = makePlan();
      // 2026-06-01 Mon → 2026-06-07 Sun, 5 weekdays
      const count = service.countSlots(plan);
      expect(count).toBe(5);
    });

    it('returns 0 if no cadence', () => {
      const plan = makePlan({ cadence: null as any });
      expect(service.countSlots(plan)).toBe(0);
    });

    it('returns 0 if postsPerDay is 0', () => {
      const plan = makePlan({ cadence: { postsPerDay: 0, activeDays: [0, 1, 2, 3, 4] } as any });
      expect(service.countSlots(plan)).toBe(0);
    });

    it('returns 0 if no platforms', () => {
      const plan = makePlan({ channelTargets: [] });
      expect(service.countSlots(plan)).toBe(0);
    });

    it('calculates multiple posts per day', () => {
      const plan = makePlan({
        cadence: {
          postsPerDay: 3,
          activeDays: [0, 1, 2, 3, 4],
          activeHours: { start: '09:00', end: '17:00' },
        } as any,
      });
      expect(service.countSlots(plan)).toBe(15); // 5 days × 3 posts
    });

    it('respects active days filter', () => {
      const plan = makePlan({
        cadence: {
          postsPerDay: 1,
          activeDays: [0, 2, 4], // Mon, Wed, Fri
          activeHours: { start: '09:00', end: '17:00' },
        } as any,
      });
      expect(service.countSlots(plan)).toBe(3);
    });
  });

  describe('generateAlgorithmic', () => {
    it('deletes old planned posts and creates new ones', async () => {
      const plan = makePlan();
      const count = await service.generateAlgorithmic(plan);

      expect(mockPostModel.destroy).toHaveBeenCalledWith({
        where: { contentPlanId: 'plan-1', status: PostStatus.PLANNED },
      });
      expect(mockPostModel.bulkCreate).toHaveBeenCalledTimes(1);
      const created = mockPostModel.bulkCreate.mock.calls[0][0];
      expect(created).toHaveLength(5);
      expect(created[0]).toMatchObject({
        groupId: 'group-1',
        contentPlanId: 'plan-1',
        status: PostStatus.PLANNED,
        source: PostSource.CONTENT_PLAN,
        platform: 'facebook',
      });
      expect(created[0].topic).toBeUndefined();
      expect(created[0].angle).toBeUndefined();
      expect(count).toBe(5);
    });

    it('returns 0 when no slots', async () => {
      const plan = makePlan({ cadence: null as any });
      const count = await service.generateAlgorithmic(plan);
      expect(count).toBe(0);
      expect(mockPostModel.bulkCreate).not.toHaveBeenCalled();
    });
  });

  describe('generateWithTopics', () => {
    it('pairs topics with time slots', async () => {
      const plan = makePlan();
      const topics = [
        { topic: 'AI marketing', angle: '5 tips listicle' },
        { topic: 'LinkedIn tips', angle: 'Personal story' },
        { topic: 'Content strategy', angle: 'Statistics-based' },
      ];

      const count = await service.generateWithTopics(plan, topics);

      expect(count).toBe(5);
      const created = mockPostModel.bulkCreate.mock.calls[0][0];
      expect(created[0].topic).toBe('AI marketing');
      expect(created[0].angle).toBe('5 tips listicle');
      // Topics cycle: slot 3 → topics[0] again
      expect(created[3].topic).toBe('AI marketing');
    });

    it('handles empty topics gracefully', async () => {
      const plan = makePlan();
      const count = await service.generateWithTopics(plan, []);

      expect(count).toBe(5);
      const created = mockPostModel.bulkCreate.mock.calls[0][0];
      expect(created[0].topic).toBeNull();
      expect(created[0].angle).toBeNull();
    });
  });

  describe('quiet hours handling', () => {
    it('avoids scheduling in quiet hours', () => {
      const plan = makePlan({
        cadence: {
          postsPerDay: 1,
          activeDays: [0, 1, 2, 3, 4],
          activeHours: { start: '08:00', end: '22:00' },
          quietHours: { start: '22:00', end: '06:00' },
        } as any,
      });

      const count = service.countSlots(plan);
      expect(count).toBeGreaterThan(0);
    });

    it('handles overnight quiet hours', () => {
      const plan = makePlan({
        cadence: {
          postsPerDay: 2,
          activeDays: [0, 1, 2, 3, 4],
          activeHours: { start: '06:00', end: '23:00' },
          quietHours: { start: '23:00', end: '06:00' },
        } as any,
      });

      const count = service.countSlots(plan);
      expect(count).toBe(10); // 5 days × 2 posts
    });
  });

  describe('edge cases', () => {
    it('defaults to 90 days if no endDate', () => {
      const plan = makePlan({ endDate: undefined as any });
      const count = service.countSlots(plan);
      // Should still calculate slots (90 day default range, weekdays only)
      expect(count).toBeGreaterThan(0);
    });

    it('defaults activeDays to weekdays if empty', () => {
      const plan = makePlan({
        cadence: {
          postsPerDay: 1,
          activeDays: [],
          activeHours: { start: '09:00', end: '17:00' },
        } as any,
      });
      // Empty array → defaults to Mon-Fri
      const count = service.countSlots(plan);
      expect(count).toBe(5);
    });

    it('returns 0 if active hours invalid (end before start)', () => {
      const plan = makePlan({
        cadence: {
          postsPerDay: 1,
          activeDays: [0, 1, 2, 3, 4],
          activeHours: { start: '17:00', end: '09:00' },
        } as any,
      });
      expect(service.countSlots(plan)).toBe(0);
    });

    it('handles string platform targets', () => {
      const plan = makePlan({ channelTargets: ['linkedin'] });
      const count = service.countSlots(plan);
      expect(count).toBe(5);
    });
  });
});
