import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { EditPreviewService } from '../../../src/content-plans/edit-preview.service';
import { Post, PostStatus } from '../../../src/posts/post.model';
import { ContentPlan } from '../../../src/content-plans/content-plan.model';

/**
 * Build a minimal ContentPlan-shaped object. The service only reads a few
 * fields off it; everything else is pass-through.
 */
function fakePlan(overrides: Partial<ContentPlan> = {}): ContentPlan {
  return {
    id: 'cp-1',
    groupId: 'grp-1',
    status: 'active',
    endDate: null,
    brandIdentityId: 'bi-1',
    publishMode: 'semi_auto',
    channelTargets: ['facebook', 'linkedin'],
    ...overrides,
  } as unknown as ContentPlan;
}

function post(partial: Partial<Post> & { id: string; status: PostStatus; platform: string }): Post {
  return {
    scheduledFor: null,
    contentText: null,
    topic: null,
    ...partial,
  } as unknown as Post;
}

describe('EditPreviewService', () => {
  let service: EditPreviewService;
  const mockPostModel = { findAll: jest.fn() };
  const mockPlanModel = { findOne: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPostModel.findAll.mockResolvedValue([]);

    const module = await Test.createTestingModule({
      providers: [
        EditPreviewService,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(ContentPlan), useValue: mockPlanModel },
      ],
    }).compile();

    service = module.get(EditPreviewService);
  });

  describe('block paths', () => {
    it('blocks with blockedReason when the plan does not exist', async () => {
      mockPlanModel.findOne.mockResolvedValue(null);
      const result = await service.preview('cp-x', 'grp-1', {} as any);
      expect(result.blocked).toBe(true);
      expect(result.blockedReason).toMatch(/nem található/);
      expect(result.needsConfirmation).toBe(false);
      expect(result.groups).toEqual([]);
    });

    it('blocks when the plan is currently generating', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan({ status: 'generating' as any }));
      const result = await service.preview('cp-1', 'grp-1', {} as any);
      expect(result.blocked).toBe(true);
      expect(result.blockedReason).toMatch(/tervezés alatt/);
    });

    it('blocks when the plan is archived', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan({ status: 'archived' as any }));
      const result = await service.preview('cp-1', 'grp-1', {} as any);
      expect(result.blocked).toBe(true);
      expect(result.blockedReason).toMatch(/[aA]rchivált/);
    });
  });

  describe('no-op edit', () => {
    it('returns needsConfirmation=false when the DTO has no impactful fields', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan());
      const result = await service.preview('cp-1', 'grp-1', { name: 'Renamed' } as any);
      expect(result.blocked).toBe(false);
      expect(result.needsConfirmation).toBe(false);
      expect(result.groups).toHaveLength(0);
      expect(result.totals).toEqual({ delete: 0, cancel: 0, regenerate: 0, untouched: 0 });
    });
  });

  describe('cadence narrowing (A5)', () => {
    it('drops planned posts outside the new activeDays', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan());
      // Sunday 2026-04-19 = DOW 6 in Monday-as-0 mapping.
      // Tuesday 2026-04-21 = DOW 1.
      mockPostModel.findAll.mockResolvedValue([
        post({
          id: 'p-sun',
          status: PostStatus.PLANNED,
          platform: 'facebook',
          scheduledFor: new Date('2026-04-19T10:00:00Z') as any,
        }),
        post({
          id: 'p-tue',
          status: PostStatus.PLANNED,
          platform: 'facebook',
          scheduledFor: new Date('2026-04-21T10:00:00Z') as any,
        }),
      ]);

      const result = await service.preview('cp-1', 'grp-1', {
        cadence: { activeDays: [1, 2, 3, 4] }, // only weekdays Mon-Thu allowed
      } as any);

      expect(result.needsConfirmation).toBe(true);
      const grp = result.groups.find((g) => g.field === 'cadence');
      expect(grp).toBeDefined();
      // Only the Sunday post falls outside
      expect(grp!.affected).toHaveLength(1);
      expect(grp!.affected[0].id).toBe('p-sun');
      expect(grp!.affected[0].action).toBe('delete');
      expect(result.totals.delete).toBe(1);
    });

    it('returns no cadence group when every planned post still fits', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan());
      mockPostModel.findAll.mockResolvedValue([
        post({
          id: 'p1',
          status: PostStatus.PLANNED,
          platform: 'facebook',
          scheduledFor: new Date('2026-04-21T10:00:00Z') as any, // Tue = DOW 1
        }),
      ]);
      const result = await service.preview('cp-1', 'grp-1', {
        cadence: { activeDays: [0, 1, 2, 3, 4, 5, 6] },
      } as any);
      expect(result.groups.find((g) => g.field === 'cadence')).toBeUndefined();
    });

    it('returns no cadence group when there are no planned posts to evaluate', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan());
      mockPostModel.findAll.mockResolvedValue([]);
      const result = await service.preview('cp-1', 'grp-1', {
        cadence: { activeDays: [1] },
      } as any);
      expect(result.groups).toHaveLength(0);
    });
  });

  describe('end date shrinking (A6)', () => {
    it('marks posts past the new end date — planned → delete, rest → cancel', async () => {
      mockPlanModel.findOne.mockResolvedValue(
        fakePlan({ endDate: '2026-06-30' as any }),
      );
      mockPostModel.findAll.mockResolvedValue([
        post({
          id: 'p-planned',
          status: PostStatus.PLANNED,
          platform: 'facebook',
          scheduledFor: new Date('2026-06-25') as any,
        }),
        post({
          id: 'p-scheduled',
          status: PostStatus.SCHEDULED,
          platform: 'linkedin',
          scheduledFor: new Date('2026-06-28') as any,
        }),
        post({
          id: 'p-approved',
          status: PostStatus.APPROVED,
          platform: 'facebook',
          scheduledFor: new Date('2026-06-26') as any,
        }),
      ]);

      const result = await service.preview('cp-1', 'grp-1', {
        endDate: '2026-06-10',
      } as any);

      const grp = result.groups.find((g) => g.field === 'endDate');
      expect(grp).toBeDefined();
      expect(grp!.affected).toHaveLength(3);
      const byId = Object.fromEntries(grp!.affected.map((a) => [a.id, a.action]));
      expect(byId['p-planned']).toBe('delete');
      expect(byId['p-scheduled']).toBe('cancel');
      expect(byId['p-approved']).toBe('cancel');
      expect(result.totals.delete).toBe(1);
      expect(result.totals.cancel).toBe(2);
    });

    it('does not warn when the new end date equals or exceeds the current one', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan({ endDate: '2026-06-30' as any }));
      const result = await service.preview('cp-1', 'grp-1', {
        endDate: '2026-07-15',
      } as any);
      expect(result.groups.find((g) => g.field === 'endDate')).toBeUndefined();
    });

    it('does not warn when newEndDate is null (expansion / removal of end)', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan({ endDate: '2026-06-30' as any }));
      const result = await service.preview('cp-1', 'grp-1', {
        endDate: null,
      } as any);
      expect(result.groups.find((g) => g.field === 'endDate')).toBeUndefined();
    });
  });

  describe('platform removal (A9)', () => {
    it('detects removed platforms and marks affected posts', async () => {
      mockPlanModel.findOne.mockResolvedValue(
        fakePlan({ channelTargets: ['facebook', 'linkedin'] as any }),
      );
      mockPostModel.findAll.mockResolvedValue([
        post({ id: 'p1', status: PostStatus.PLANNED, platform: 'linkedin' }),
        post({ id: 'p2', status: PostStatus.SCHEDULED, platform: 'linkedin' }),
      ]);

      const result = await service.preview('cp-1', 'grp-1', {
        platforms: ['facebook'],
      } as any);

      const grp = result.groups.find((g) => g.field === 'platforms');
      expect(grp).toBeDefined();
      expect(grp!.summary).toMatch(/linkedin/);
      expect(grp!.affected.find((a) => a.id === 'p1')!.action).toBe('delete');
      expect(grp!.affected.find((a) => a.id === 'p2')!.action).toBe('cancel');
    });

    it('no-op when the new list covers every current platform', async () => {
      mockPlanModel.findOne.mockResolvedValue(
        fakePlan({ channelTargets: ['facebook'] as any }),
      );
      const result = await service.preview('cp-1', 'grp-1', {
        platforms: ['facebook', 'linkedin'], // adding, not removing
      } as any);
      expect(result.groups.find((g) => g.field === 'platforms')).toBeUndefined();
    });

    it('handles channelTargets stored as objects with platform keys', async () => {
      mockPlanModel.findOne.mockResolvedValue(
        fakePlan({
          channelTargets: [{ platform: 'facebook' }, { platform: 'linkedin' }] as any,
        }),
      );
      mockPostModel.findAll.mockResolvedValue([
        post({ id: 'p1', status: PostStatus.PLANNED, platform: 'linkedin' }),
      ]);
      const result = await service.preview('cp-1', 'grp-1', {
        platforms: ['facebook'],
      } as any);
      expect(result.groups.find((g) => g.field === 'platforms')).toBeDefined();
    });
  });

  describe('notice-only groups', () => {
    it('emits a brandIdentityId notice when the brand is switched', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan({ brandIdentityId: 'bi-1' }));
      const result = await service.preview('cp-1', 'grp-1', {
        brandIdentityId: 'bi-2',
      } as any);
      const grp = result.groups.find((g) => g.field === 'brandIdentityId');
      expect(grp).toBeDefined();
      expect(grp!.affected).toEqual([]); // notice-only, no per-post rows
      expect(result.needsConfirmation).toBe(true);
    });

    it('emits a publishMode notice when toggled semi_auto → autopilot', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan({ publishMode: 'semi_auto' as any }));
      const result = await service.preview('cp-1', 'grp-1', {
        publishMode: 'autopilot',
      } as any);
      const grp = result.groups.find((g) => g.field === 'publishMode');
      expect(grp).toBeDefined();
      expect(grp!.label).toMatch(/Autopilot/);
      expect(grp!.summary).toMatch(/automatikusan publikálódnak/);
    });

    it('emits the inverse publishMode notice when toggled autopilot → semi_auto', async () => {
      mockPlanModel.findOne.mockResolvedValue(fakePlan({ publishMode: 'autopilot' as any }));
      const result = await service.preview('cp-1', 'grp-1', {
        publishMode: 'semi_auto',
      } as any);
      const grp = result.groups.find((g) => g.field === 'publishMode');
      expect(grp!.summary).toMatch(/jóváhagyásra várnak/);
    });
  });

  describe('totals', () => {
    it('rolls up counts across all groups', async () => {
      mockPlanModel.findOne.mockResolvedValue(
        fakePlan({
          channelTargets: ['facebook', 'linkedin'] as any,
          endDate: '2026-06-30' as any,
        }),
      );
      // findAll is called 3x (cadence → planned, endDate → shrink, platforms → removed).
      // Return realistic rows only for the endDate call, empty for others.
      mockPostModel.findAll
        .mockResolvedValueOnce([]) // cadence query
        .mockResolvedValueOnce([
          post({
            id: 'p1',
            status: PostStatus.PLANNED,
            platform: 'facebook',
            scheduledFor: new Date('2026-06-25') as any,
          }),
        ])
        .mockResolvedValueOnce([
          post({ id: 'p2', status: PostStatus.SCHEDULED, platform: 'linkedin' }),
        ]);

      const result = await service.preview('cp-1', 'grp-1', {
        cadence: { activeDays: [1] },
        endDate: '2026-06-10',
        platforms: ['facebook'], // removes linkedin
      } as any);

      expect(result.totals.delete).toBe(1);
      expect(result.totals.cancel).toBe(1);
      expect(result.needsConfirmation).toBe(true);
    });
  });
});
