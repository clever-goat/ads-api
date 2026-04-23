import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { BillingService } from '../../../src/billing/billing.service';
import { UsageEvent } from '../../../src/usage/usage-event.model';
import { Group } from '../../../src/groups/group.model';
import { Post } from '../../../src/posts/post.model';
import { Subscription, SubscriptionStatus } from '../../../src/billing/subscription.model';
import { NotificationsService } from '../../../src/notifications/notifications.service';

describe('BillingService', () => {
  let service: BillingService;
  const mockUsageEventModel = { count: jest.fn(), create: jest.fn() };
  const mockGroupModel = { findByPk: jest.fn(), count: jest.fn() };
  const mockPostModel = { count: jest.fn() };
  const mockSubscriptionModel = { findOne: jest.fn() };
  const mockNotifications = { send: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    // Default mock implementations — `clearAllMocks` only clears call history,
    // not mockResolvedValue implementations. Re-set defaults so per-test
    // overrides don't leak between tests.
    mockGroupModel.findByPk.mockResolvedValue(null);
    mockSubscriptionModel.findOne.mockResolvedValue(null);
    mockNotifications.send.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: getModelToken(UsageEvent), useValue: mockUsageEventModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(Subscription), useValue: mockSubscriptionModel },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    service = module.get(BillingService);
  });

  // Helper to build a Subscription-shaped object for resolveTier tests
  const sub = (overrides: Record<string, any> = {}) => ({
    tier: 'pro',
    status: SubscriptionStatus.ACTIVE,
    currentPeriodEnd: null,
    ...overrides,
  }) as any;

  describe('resolveTier', () => {
    it('returns free when no subscription exists', () => {
      expect(service.resolveTier(null)).toBe('free');
    });

    it('returns tier for active subscription', () => {
      expect(service.resolveTier(sub({ status: SubscriptionStatus.ACTIVE, tier: 'pro' }))).toBe('pro');
    });

    it('returns tier for trialing subscription', () => {
      expect(service.resolveTier(sub({ status: SubscriptionStatus.TRIALING, tier: 'starter' }))).toBe('starter');
    });

    it('returns tier for canceled sub when period has not ended', () => {
      const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      expect(service.resolveTier(sub({ status: SubscriptionStatus.CANCELED, tier: 'pro', currentPeriodEnd: future }))).toBe('pro');
    });

    it('returns free for canceled sub when period has ended', () => {
      const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
      expect(service.resolveTier(sub({ status: SubscriptionStatus.CANCELED, tier: 'pro', currentPeriodEnd: past }))).toBe('free');
    });

    it('returns tier for past_due within 30-day grace', () => {
      const recentPeriodEnd = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
      expect(service.resolveTier(sub({ status: SubscriptionStatus.PAST_DUE, tier: 'agency', currentPeriodEnd: recentPeriodEnd }))).toBe('agency');
    });

    it('returns free for past_due beyond grace period', () => {
      const oldPeriodEnd = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
      expect(service.resolveTier(sub({ status: SubscriptionStatus.PAST_DUE, tier: 'pro', currentPeriodEnd: oldPeriodEnd }))).toBe('free');
    });

    it('returns free for unpaid status', () => {
      expect(service.resolveTier(sub({ status: SubscriptionStatus.UNPAID, tier: 'pro' }))).toBe('free');
    });

    it('returns free for incomplete status', () => {
      expect(service.resolveTier(sub({ status: SubscriptionStatus.INCOMPLETE, tier: 'pro' }))).toBe('free');
    });
  });

  describe('getTier', () => {
    it('returns free when group is not found', async () => {
      mockGroupModel.findByPk.mockResolvedValue(null);
      expect(await service.getTier('grp-1')).toBe('free');
    });

    it('returns free when org has no subscription', async () => {
      mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
      mockSubscriptionModel.findOne.mockResolvedValue(null);
      expect(await service.getTier('grp-1')).toBe('free');
    });

    it('returns tier from active subscription', async () => {
      mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
      mockSubscriptionModel.findOne.mockResolvedValue({
        tier: 'pro',
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: null,
      });
      expect(await service.getTier('grp-1')).toBe('pro');
    });

    it('orders by createdAt DESC to pick the most recent subscription', async () => {
      mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
      mockSubscriptionModel.findOne.mockResolvedValue({
        tier: 'starter',
        status: SubscriptionStatus.ACTIVE,
      });
      await service.getTier('grp-1');
      expect(mockSubscriptionModel.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { organizationId: 'org-1' },
          order: [['createdAt', 'DESC']],
        }),
      );
    });
  });

  describe('getLimits', () => {
    it('returns correct limits for free tier', () => {
      const limits = service.getLimits('free');
      expect(limits.monthlyPosts).toBe(15);
      expect(limits.monthlyImageGenerations).toBe(5);
      expect(limits.iterationsPerPost).toBe(5);
      expect(limits.connections).toBe(2);
    });

    it('returns unlimited posts for starter tier', () => {
      const limits = service.getLimits('starter');
      expect(limits.monthlyPosts).toBeNull();
      expect(limits.monthlyImageGenerations).toBe(50);
    });

    it('returns unlimited everything for pro tier', () => {
      const limits = service.getLimits('pro');
      expect(limits.monthlyPosts).toBeNull();
      expect(limits.monthlyImageGenerations).toBeNull();
    });
  });

  describe('checkCanGenerate', () => {
    it('allows generation under monthly post limit', async () => {
      mockUsageEventModel.count.mockResolvedValue(10);
      await expect(service.checkCanGenerate('grp-1')).resolves.toBeUndefined();
    });

    it('throws when at monthly post limit', async () => {
      mockUsageEventModel.count.mockResolvedValue(15);
      await expect(service.checkCanGenerate('grp-1')).rejects.toThrow(BadRequestException);
      await expect(service.checkCanGenerate('grp-1')).rejects.toThrow('havi poszt limitedet');
    });

    it('counts only generation events from last 30 days', async () => {
      mockUsageEventModel.count.mockResolvedValue(0);
      await service.checkCanGenerate('grp-1');

      expect(mockUsageEventModel.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ eventType: 'generation' }),
        }),
      );
    });

    it('enforces the UTC-day daily cap independently of the monthly cap', async () => {
      // Pro tier: monthly unlimited, daily 200. 200 events today → next
      // generation should reject with the daily message, not the monthly one.
      mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
      mockSubscriptionModel.findOne.mockResolvedValue({
        tier: 'pro',
        status: SubscriptionStatus.ACTIVE,
      });
      mockUsageEventModel.count.mockResolvedValue(200);

      await expect(service.checkCanGenerate('grp-1')).rejects.toThrow(
        /napi poszt limitet/,
      );
    });

    it('uses start-of-UTC-day as the daily window cutoff', async () => {
      mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
      mockSubscriptionModel.findOne.mockResolvedValue({
        tier: 'pro',
        status: SubscriptionStatus.ACTIVE,
      });
      mockUsageEventModel.count.mockResolvedValue(0);

      const now = new Date();
      await service.checkCanGenerate('grp-1');

      // The first count call is the daily check — inspect its `createdAt.gte`
      // filter and assert it's set to the UTC midnight boundary.
      const firstCall = mockUsageEventModel.count.mock.calls[0][0];
      const dayStart: Date = firstCall.where.createdAt[Object.getOwnPropertySymbols(firstCall.where.createdAt)[0]];
      expect(dayStart.getUTCHours()).toBe(0);
      expect(dayStart.getUTCMinutes()).toBe(0);
      expect(dayStart.getUTCSeconds()).toBe(0);
      expect(dayStart.getUTCDate()).toBe(now.getUTCDate());
    });
  });

  describe('checkCanGenerateImage', () => {
    it('allows under monthly image limit', async () => {
      mockUsageEventModel.count.mockResolvedValue(3);
      await expect(service.checkCanGenerateImage('grp-1')).resolves.toBeUndefined();
    });

    it('throws when at monthly image limit', async () => {
      mockUsageEventModel.count.mockResolvedValue(5);
      await expect(service.checkCanGenerateImage('grp-1')).rejects.toThrow('havi kép limitedet');
    });
  });

  describe('getMaxIterations', () => {
    it('returns 5 for free tier', async () => {
      expect(await service.getMaxIterations('grp-1')).toBe(5);
    });
  });

  describe('logEvent', () => {
    it('creates a usage event record', async () => {
      mockUsageEventModel.create.mockResolvedValue({ id: 'ue-1' });

      await service.logEvent('grp-1', 'user-1', 'generation' as any, 'post-1', { platform: 'facebook' });

      expect(mockUsageEventModel.create).toHaveBeenCalledWith({
        groupId: 'grp-1',
        userId: 'user-1',
        eventType: 'generation',
        postId: 'post-1',
        metadata: { platform: 'facebook' },
      });
    });
  });

  describe('getUsageSummary', () => {
    beforeEach(() => {
      mockGroupModel.findByPk.mockResolvedValue({ id: 'grp-1', organizationId: 'org-1' });
      mockGroupModel.count.mockResolvedValue(1);
    });

    it('returns full usage summary for free tier (no daily caps)', async () => {
      mockUsageEventModel.count
        .mockResolvedValueOnce(3)  // monthly posts
        .mockResolvedValueOnce(2)  // monthly images
        .mockResolvedValueOnce(1)  // daily posts (counted but not returned)
        .mockResolvedValueOnce(0); // daily images (counted but not returned)
      mockPostModel.count.mockResolvedValueOnce(5); // reserved

      const result = await service.getUsageSummary('grp-1');

      expect(result).toMatchObject({
        tier: 'free',
        monthlyPosts: { used: 3, reserved: 5, limit: 15 },
        monthlyImages: { used: 2, limit: 5 },
        connections: { used: 0, limit: 2 },
        projects: { used: 1, limit: 1 },
      });
      // Free tier has no daily caps configured → these fields are null
      // (so the frontend knows not to render a daily ring for them).
      expect(result.dailyPosts).toBeNull();
      expect(result.dailyImages).toBeNull();
      expect(result.platformCharLimits).toBeDefined();
    });

    it('exposes daily caps + resetsAt for pro tier', async () => {
      mockSubscriptionModel.findOne.mockResolvedValue({
        tier: 'pro',
        status: SubscriptionStatus.ACTIVE,
      });
      mockUsageEventModel.count
        .mockResolvedValueOnce(10)  // monthly posts
        .mockResolvedValueOnce(5)   // monthly images
        .mockResolvedValueOnce(40)  // daily posts
        .mockResolvedValueOnce(15); // daily images
      mockPostModel.count.mockResolvedValueOnce(0);

      const result = await service.getUsageSummary('grp-1');

      expect(result.dailyPosts).toEqual({
        used: 40,
        limit: 200,
        resetsAt: expect.any(String),
      });
      expect(result.dailyImages).toEqual({
        used: 15,
        limit: 100,
        resetsAt: expect.any(String),
      });

      // resetsAt should be next UTC midnight, and within 24h of now.
      const resetsAt = new Date(result.dailyPosts!.resetsAt);
      expect(resetsAt.getUTCHours()).toBe(0);
      expect(resetsAt.getTime() - Date.now()).toBeGreaterThan(0);
      expect(resetsAt.getTime() - Date.now()).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    });

    it('counts are independent of post deletion', async () => {
      mockUsageEventModel.count
        .mockResolvedValueOnce(8)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0);
      mockPostModel.count.mockResolvedValueOnce(0);

      const result = await service.getUsageSummary('grp-1');
      expect(result.monthlyPosts!.used).toBe(8);
    });
  });
});
