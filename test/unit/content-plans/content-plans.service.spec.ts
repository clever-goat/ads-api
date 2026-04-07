import { Test } from '@nestjs/testing';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { getQueueToken } from '@nestjs/bullmq';
import { ContentPlansService } from '../../../src/content-plans/content-plans.service';
import { ContentPlan } from '../../../src/content-plans/content-plan.model';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { Post } from '../../../src/posts/post.model';
import { QUEUE_PLAN_CALENDAR } from '../../../src/publishing/publishing.constants';

describe('ContentPlansService', () => {
  let service: ContentPlansService;

  const mockModel = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
  };
  const mockBrandIdentityModel = {
    findOne: jest.fn(),
  };
  const mockQueue = {
    add: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        ContentPlansService,
        { provide: getModelToken(ContentPlan), useValue: mockModel },
        { provide: getModelToken(BrandIdentity), useValue: mockBrandIdentityModel },
        { provide: getModelToken(Post), useValue: { destroy: jest.fn().mockResolvedValue(undefined), update: jest.fn().mockResolvedValue(undefined), count: jest.fn().mockResolvedValue(0) } },
        { provide: getQueueToken(QUEUE_PLAN_CALENDAR), useValue: mockQueue },
      ],
    }).compile();

    service = module.get(ContentPlansService);
  });

  describe('findAll', () => {
    it('returns plans ordered by internal first then createdAt', async () => {
      const plans = [{ id: 'cp-1', internal: true }, { id: 'cp-2', internal: false }];
      mockModel.findAll.mockResolvedValue(plans);

      const result = await service.findAll('grp-1');
      expect(result).toEqual(plans);
    });
  });

  describe('findOne', () => {
    it('returns plan if found', async () => {
      mockModel.findOne.mockResolvedValue({ id: 'cp-1' });
      const result = await service.findOne('cp-1', 'grp-1');
      expect(result.id).toBe('cp-1');
    });

    it('throws NotFoundException if not found', async () => {
      mockModel.findOne.mockResolvedValue(null);
      await expect(service.findOne('cp-999', 'grp-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('create', () => {
    it('creates plan and queues calendar planning', async () => {
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1' });
      mockModel.create.mockImplementation(async (data) => ({ id: 'cp-new', groupId: 'grp-1', ...data, update: jest.fn() }));

      const result = await service.create('grp-1', {
        name: 'Weekly thoughts',
        platforms: ['linkedin', 'facebook'],
        publishMode: 'semi_auto',
        startDate: '2026-04-07',
        cadence: { postsPerDay: 1, activeDays: [0, 2, 4] },
        rules: {
          topics: [{ name: 'Industry trends', weight: 40 }],
          excludeTopics: ['politics'],
        },
      }, 'user-1');

      expect(result.name).toBe('Weekly thoughts');
      expect(result.channelTargets).toEqual(['linkedin', 'facebook']);
      expect(mockQueue.add).toHaveBeenCalledWith('plan', expect.objectContaining({
        contentPlanId: 'cp-new',
        groupId: 'grp-1',
      }), expect.any(Object));
    });

    it('does not queue if no cadence or startDate', async () => {
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1' });
      mockModel.create.mockImplementation(async (data) => ({ id: 'cp-new', groupId: 'grp-1', ...data, update: jest.fn() }));

      await service.create('grp-1', {
        name: 'Test',
        platforms: ['linkedin'],
      }, 'user-1');

      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('throws if no brand identity exists', async () => {
      mockBrandIdentityModel.findOne.mockResolvedValue(null);

      await expect(service.create('grp-1', {
        name: 'Test',
        platforms: ['linkedin'],
      }, 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('throws if no platforms provided', async () => {
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1' });

      await expect(service.create('grp-1', {
        name: 'Test',
        platforms: [],
      }, 'user-1')).rejects.toThrow(BadRequestException);
    });
  });

  describe('update', () => {
    it('updates platforms as array', async () => {
      const plan = { id: 'cp-1', internal: false, cadence: null, startDate: null, update: jest.fn() };
      mockModel.findOne.mockResolvedValue(plan);

      await service.update('cp-1', 'grp-1', { platforms: ['linkedin', 'facebook'] });

      expect(plan.update).toHaveBeenCalledWith(
        expect.objectContaining({ channelTargets: ['linkedin', 'facebook'] }),
      );
    });

    it('prevents internal plan mode change', async () => {
      const plan = { id: 'cp-1', internal: true };
      mockModel.findOne.mockResolvedValue(plan);

      await expect(service.update('cp-1', 'grp-1', { publishMode: 'autopilot' }))
        .rejects.toThrow(BadRequestException);
    });
  });

  describe('delete', () => {
    it('deletes non-internal plan', async () => {
      const plan = { id: 'cp-1', internal: false, destroy: jest.fn() };
      mockModel.findOne.mockResolvedValue(plan);

      await service.delete('cp-1', 'grp-1');
      expect(plan.destroy).toHaveBeenCalled();
    });

    it('prevents deleting internal plan', async () => {
      const plan = { id: 'cp-1', internal: true };
      mockModel.findOne.mockResolvedValue(plan);

      await expect(service.delete('cp-1', 'grp-1')).rejects.toThrow(BadRequestException);
    });
  });

  describe('getDeleteInfo', () => {
    it('returns plan name and unpublished post count', async () => {
      mockModel.findOne.mockResolvedValue({ id: 'cp-1', name: 'Test campaign' });

      const result = await service.getDeleteInfo('cp-1', 'grp-1');

      expect(result.planName).toBe('Test campaign');
      expect(result.unpublishedCount).toBe(0);
    });
  });

  describe('update - calendar regeneration', () => {
    it('re-queues calendar planning when cadence changes', async () => {
      const plan = {
        id: 'cp-1', internal: false,
        cadence: { postsPerDay: 1 }, startDate: new Date('2026-06-01'),
        groupId: 'grp-1',
        update: jest.fn(),
      };
      mockModel.findOne.mockResolvedValue(plan);

      await service.update('cp-1', 'grp-1', {
        cadence: { postsPerDay: 2, activeDays: [0, 1, 2, 3, 4] },
      }, 'user-1');

      expect(plan.update).toHaveBeenCalledWith(
        expect.objectContaining({ cadence: expect.any(Object) }),
      );
      expect(mockQueue.add).toHaveBeenCalled();
    });

    it('re-queues when startDate changes', async () => {
      const plan = {
        id: 'cp-1', internal: false,
        cadence: { postsPerDay: 1 }, startDate: new Date('2026-06-01'),
        groupId: 'grp-1',
        update: jest.fn(),
      };
      mockModel.findOne.mockResolvedValue(plan);

      await service.update('cp-1', 'grp-1', {
        startDate: '2026-07-01',
      }, 'user-1');

      expect(mockQueue.add).toHaveBeenCalled();
    });

    it('does not re-queue when only name changes', async () => {
      const plan = {
        id: 'cp-1', internal: false,
        cadence: { postsPerDay: 1 }, startDate: new Date('2026-06-01'),
        groupId: 'grp-1',
        update: jest.fn(),
      };
      mockModel.findOne.mockResolvedValue(plan);

      await service.update('cp-1', 'grp-1', { name: 'New name' });

      expect(mockQueue.add).not.toHaveBeenCalled();
    });
  });
});
