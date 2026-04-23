import { Test } from '@nestjs/testing';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { getQueueToken } from '@nestjs/bullmq';
import { ContentPlansService } from '../../../src/content-plans/content-plans.service';
import { ContentPlan, ContentPlanStatus } from '../../../src/content-plans/content-plan.model';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { Post } from '../../../src/posts/post.model';
import { QUEUE_PLAN_CALENDAR } from '../../../src/publishing/publishing.constants';
import { BillingService } from '../../../src/billing/billing.service';
import { MediaFoldersService } from '../../../src/media-assets/media-folders.service';
import { EditPreviewService } from '../../../src/content-plans/edit-preview.service';
import { PostCascadeService } from '../../../src/content-plans/post-cascade.service';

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
  const mockBillingService = {
    getTier: jest.fn().mockResolvedValue('pro'),
    getLimits: jest.fn().mockReturnValue({ calendarIntelligence: true }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        ContentPlansService,
        { provide: getModelToken(ContentPlan), useValue: mockModel },
        { provide: getModelToken(BrandIdentity), useValue: mockBrandIdentityModel },
        {
          provide: getModelToken(Post),
          useValue: {
            destroy: jest.fn().mockResolvedValue(undefined),
            update: jest.fn().mockResolvedValue(undefined),
            count: jest.fn().mockResolvedValue(0),
            findAll: jest.fn().mockResolvedValue([]),
          },
        },
        { provide: getQueueToken(QUEUE_PLAN_CALENDAR), useValue: mockQueue },
        { provide: BillingService, useValue: mockBillingService },
        {
          provide: MediaFoldersService,
          useValue: {
            createForContentPlan: jest.fn().mockResolvedValue({ id: 'folder-1' }),
            deleteForContentPlan: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: EditPreviewService,
          useValue: {
            // Default: no destructive changes — the test that checks the
            // confirmation flow overrides this per-case.
            preview: jest.fn().mockResolvedValue({
              needsConfirmation: false,
              affectedPosts: [],
              operations: [],
            }),
          },
        },
        {
          provide: PostCascadeService,
          useValue: {
            deletePostsByIds: jest.fn().mockResolvedValue(undefined),
            cancelPostsByIds: jest.fn().mockResolvedValue(undefined),
            nullifyContentPlanId: jest.fn().mockResolvedValue(undefined),
            resetPostsToPlanned: jest.fn().mockResolvedValue(undefined),
          },
        },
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
    it('deletes archived non-internal plan', async () => {
      // Delete requires the plan to be archived first — the service throws
      // 412 PRECONDITION_FAILED on non-archived rows.
      const plan = {
        id: 'cp-1',
        internal: false,
        status: ContentPlanStatus.ARCHIVED,
        destroy: jest.fn(),
      };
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

  describe('tier gating', () => {
    it('blocks INTELLIGENT scheduling mode for tiers without calendarIntelligence', async () => {
      mockBillingService.getTier.mockResolvedValue('free');
      mockBillingService.getLimits.mockReturnValue({ calendarIntelligence: false });
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1' });

      await expect(
        service.create('grp-1', {
          name: 'Smart calendar',
          platforms: ['linkedin'],
          schedulingMode: 'intelligent',
        } as any, 'user-1'),
      ).rejects.toThrow(/Calendar Intelligence csak Pro/);
    });

    it('blocks AUTOPILOT publish mode for tiers without autopilot', async () => {
      mockBillingService.getTier.mockResolvedValue('starter');
      mockBillingService.getLimits.mockReturnValue({
        calendarIntelligence: false,
        autopilot: false,
      });
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1' });

      await expect(
        service.create('grp-1', {
          name: 'auto',
          platforms: ['linkedin'],
          publishMode: 'autopilot',
        } as any, 'user-1'),
      ).rejects.toThrow(/Autopilot mód csak Pro/);
    });

    it('allows INTELLIGENT for Pro tier (calendarIntelligence=true)', async () => {
      mockBillingService.getTier.mockResolvedValue('pro');
      mockBillingService.getLimits.mockReturnValue({
        calendarIntelligence: true,
        autopilot: true,
      });
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1' });
      mockModel.create.mockImplementation(async (data) => ({
        id: 'cp-ok',
        ...data,
        update: jest.fn(),
      }));

      await expect(
        service.create('grp-1', {
          name: 'smart',
          platforms: ['linkedin'],
          schedulingMode: 'intelligent',
        } as any, 'user-1'),
      ).resolves.toBeDefined();
    });
  });

  describe('update state guards', () => {
    it('rejects non-status edits on a GENERATING campaign (423 LOCKED)', async () => {
      const plan = {
        id: 'cp-1',
        internal: false,
        status: ContentPlanStatus.GENERATING,
      };
      mockModel.findOne.mockResolvedValue(plan);

      await expect(
        service.update('cp-1', 'grp-1', { name: 'Rename while generating' }),
      ).rejects.toThrow(/tervezés alatt/);
    });

    it('rejects non-status edits on an ARCHIVED campaign (conflict)', async () => {
      const plan = {
        id: 'cp-1',
        internal: false,
        status: ContentPlanStatus.ARCHIVED,
      };
      mockModel.findOne.mockResolvedValue(plan);

      await expect(
        service.update('cp-1', 'grp-1', { name: 'rename' }),
      ).rejects.toThrow(/Archivált kampány/);
    });

    it('allows an unarchive — pure status change to ACTIVE', async () => {
      const plan = {
        id: 'cp-1',
        internal: false,
        status: ContentPlanStatus.ARCHIVED,
        cadence: null,
        startDate: null,
        update: jest.fn(),
      };
      mockModel.findOne.mockResolvedValue(plan);

      await service.update('cp-1', 'grp-1', { status: ContentPlanStatus.ACTIVE });
      expect(plan.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: ContentPlanStatus.ACTIVE }),
      );
    });
  });

  describe('update — preview confirmation', () => {
    const plan = () => ({
      id: 'cp-1',
      internal: false,
      status: ContentPlanStatus.ACTIVE,
      cadence: null,
      startDate: null,
      update: jest.fn(),
    });

    it('refuses destructive edits without confirmDestructiveChanges=true', async () => {
      mockModel.findOne.mockResolvedValue(plan());
      mockBrandIdentityModel.findOne.mockResolvedValue({ id: 'bi-1' });

      // Configure preview to signal destructive changes.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const editPreviewMock = (service as any).editPreview;
      editPreviewMock.preview.mockResolvedValueOnce({
        needsConfirmation: true,
        groups: [
          { affected: [{ id: 'p1', action: 'delete' }] },
          { affected: [{ id: 'p2', action: 'cancel' }] },
        ],
        totals: { delete: 1, cancel: 1, regenerate: 0, untouched: 0 },
      });

      await expect(
        service.update('cp-1', 'grp-1', { platforms: ['linkedin'] }),
      ).rejects.toThrow(/confirmDestructiveChanges/);
    });

    it('runs the cascade when confirmDestructiveChanges=true is passed', async () => {
      const p = plan();
      mockModel.findOne.mockResolvedValue(p);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { editPreview, cascade } = service as any;
      editPreview.preview.mockResolvedValueOnce({
        needsConfirmation: true,
        groups: [
          {
            affected: [
              { id: 'p-del-1', action: 'delete' },
              { id: 'p-del-2', action: 'delete' },
              { id: 'p-cancel-1', action: 'cancel' },
            ],
          },
        ],
        totals: { delete: 2, cancel: 1, regenerate: 0, untouched: 0 },
      });

      await service.update(
        'cp-1',
        'grp-1',
        { platforms: ['linkedin'], confirmDestructiveChanges: true } as any,
        'user-1',
      );

      expect(cascade.deletePostsByIds).toHaveBeenCalledWith(
        ['p-del-1', 'p-del-2'],
        'campaign_edit',
        'user-1',
      );
      expect(cascade.cancelPostsByIds).toHaveBeenCalledWith(
        ['p-cancel-1'],
        'campaign_edit',
        'user-1',
      );
    });

    it('triggers resetPostsToPlanned when regenerateExistingDrafts=true', async () => {
      const p = plan();
      mockModel.findOne.mockResolvedValue(p);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { cascade } = service as any;

      await service.update(
        'cp-1',
        'grp-1',
        { name: 'x', regenerateExistingDrafts: true } as any,
        'user-1',
      );

      expect(cascade.resetPostsToPlanned).toHaveBeenCalledWith(
        'cp-1',
        'user_requested_regenerate_via_update',
        'user-1',
      );
    });

    it('cancels scheduled posts on pause + cancelScheduled=true', async () => {
      const p = plan();
      mockModel.findOne.mockResolvedValue(p);
      const postModel = (service as any).postModel;
      postModel.findAll.mockResolvedValueOnce([{ id: 'sched-1' }, { id: 'sched-2' }]);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { cascade } = service as any;

      await service.update(
        'cp-1',
        'grp-1',
        {
          status: ContentPlanStatus.PAUSED,
          cancelScheduled: true,
        } as any,
        'user-1',
      );

      expect(cascade.cancelPostsByIds).toHaveBeenCalledWith(
        ['sched-1', 'sched-2'],
        'campaign_paused_with_cancel_scheduled',
        'user-1',
      );
    });

    it('pause WITHOUT cancelScheduled keeps the scheduled posts alone', async () => {
      const p = plan();
      mockModel.findOne.mockResolvedValue(p);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { cascade } = service as any;

      await service.update(
        'cp-1',
        'grp-1',
        { status: ContentPlanStatus.PAUSED } as any,
        'user-1',
      );
      expect(cascade.cancelPostsByIds).not.toHaveBeenCalled();
    });
  });

  describe('delete — cascade partitioning', () => {
    it('partitions posts by status and calls delete / cancel / nullify accordingly', async () => {
      const plan = {
        id: 'cp-1',
        internal: false,
        status: ContentPlanStatus.ARCHIVED,
        destroy: jest.fn(),
      };
      mockModel.findOne.mockResolvedValue(plan);

      const postModel = (service as any).postModel;
      postModel.findAll.mockResolvedValueOnce([
        { id: 'published-1', status: 'published' },
        { id: 'scheduled-1', status: 'scheduled' },
        { id: 'approved-1', status: 'approved' },
        { id: 'needs-review-1', status: 'needs_review' },
        { id: 'planned-1', status: 'planned' },
        { id: 'draft-1', status: 'draft' },
      ]);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { cascade } = service as any;
      const result = await service.delete('cp-1', 'grp-1', {}, 'user-1');

      expect(cascade.deletePostsByIds).toHaveBeenCalledWith(
        ['planned-1', 'draft-1'],
        'campaign_deleted',
        'user-1',
      );
      expect(cascade.cancelPostsByIds).toHaveBeenCalledWith(
        ['scheduled-1', 'approved-1', 'needs-review-1'],
        'campaign_deleted',
        'user-1',
      );
      expect(cascade.nullifyContentPlanId).toHaveBeenCalledWith(
        ['published-1'],
        'campaign_deleted',
        'user-1',
      );
      expect(result).toEqual({
        deleted: true,
        postsDeleted: 2,
        postsCanceled: 3,
        postsKeptAnonymized: 1,
      });
    });

    it('passes deleteAssets=true to MediaFoldersService when mediaAction=delete', async () => {
      const plan = {
        id: 'cp-1',
        internal: false,
        status: ContentPlanStatus.ARCHIVED,
        destroy: jest.fn(),
      };
      mockModel.findOne.mockResolvedValue(plan);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mediaFolders = (service as any).mediaFolders;
      await service.delete('cp-1', 'grp-1', { mediaAction: 'delete' });

      expect(mediaFolders.deleteForContentPlan).toHaveBeenCalledWith('grp-1', 'cp-1', true);
    });

    it('defaults to move_to_root when no mediaAction is provided', async () => {
      const plan = {
        id: 'cp-1',
        internal: false,
        status: ContentPlanStatus.ARCHIVED,
        destroy: jest.fn(),
      };
      mockModel.findOne.mockResolvedValue(plan);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mediaFolders = (service as any).mediaFolders;
      await service.delete('cp-1', 'grp-1');
      expect(mediaFolders.deleteForContentPlan).toHaveBeenCalledWith('grp-1', 'cp-1', false);
    });
  });
});
