import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { BillingService } from '../../../src/billing/billing.service';
import { UsageEvent } from '../../../src/usage/usage-event.model';
import { Group } from '../../../src/groups/group.model';
import { Post } from '../../../src/posts/post.model';

describe('BillingService', () => {
  let service: BillingService;
  const mockUsageEventModel = { count: jest.fn(), create: jest.fn() };
  const mockGroupModel = { findByPk: jest.fn(), count: jest.fn() };
  const mockPostModel = { count: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: getModelToken(UsageEvent), useValue: mockUsageEventModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: getModelToken(Post), useValue: mockPostModel },
      ],
    }).compile();

    service = module.get(BillingService);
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

    it('returns full usage summary for free tier', async () => {
      mockUsageEventModel.count
        .mockResolvedValueOnce(3)  // monthly posts
        .mockResolvedValueOnce(2); // monthly images
      mockPostModel.count.mockResolvedValueOnce(5); // reserved

      const result = await service.getUsageSummary('grp-1');

      expect(result).toMatchObject({
        tier: 'free',
        monthlyPosts: { used: 3, reserved: 5, limit: 15 },
        monthlyImages: { used: 2, limit: 5 },
        connections: { used: 0, limit: 2 },
        projects: { used: 1, limit: 1 },
      });
      expect(result.platformCharLimits).toBeDefined();
    });

    it('counts are independent of post deletion', async () => {
      mockUsageEventModel.count
        .mockResolvedValueOnce(8)
        .mockResolvedValueOnce(0);
      mockPostModel.count.mockResolvedValueOnce(0);

      const result = await service.getUsageSummary('grp-1');
      expect(result.monthlyPosts!.used).toBe(8);
    });
  });
});
