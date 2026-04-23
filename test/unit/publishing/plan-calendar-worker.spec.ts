import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { PlanCalendarWorker } from '../../../src/publishing/workers/plan-calendar-worker';
import { ContentPlan, SchedulingMode } from '../../../src/content-plans/content-plan.model';
import { Group } from '../../../src/groups/group.model';
import { CalendarPlannerService } from '../../../src/publishing/calendar-planner.service';
import { IntelligentSchedulerService } from '../../../src/publishing/intelligent-scheduler.service';
import { PlannedPostGeneratorService } from '../../../src/publishing/planned-post-generator.service';
import { NotificationsService } from '../../../src/notifications/notifications.service';

describe('PlanCalendarWorker', () => {
  let worker: PlanCalendarWorker;

  const mockPlanModel = { findByPk: jest.fn(), update: jest.fn() };
  const mockGroupModel = { findByPk: jest.fn() };
  const mockCalendarPlanner = { plan: jest.fn() };
  const mockIntelligentScheduler = { plan: jest.fn() };
  const mockPlannedPostGen = {
    countSlots: jest.fn().mockReturnValue(10),
    generateWithTopics: jest.fn(),
    generateFromIntelligentPlan: jest.fn(),
    generateAlgorithmic: jest.fn(),
  };
  const mockNotifications = { send: jest.fn() };

  const fakeJob = (overrides: any = {}) => ({
    data: { contentPlanId: 'plan-1', groupId: 'group-1', userId: 'user-1', ...overrides },
    attemptsMade: 0,
    opts: { attempts: 3 },
  } as any);

  const fakePlan = (overrides: any = {}) => ({
    id: 'plan-1',
    name: 'Test Campaign',
    schedulingMode: SchedulingMode.MANUAL,
    cadence: { postsPerDay: 1 },
    update: jest.fn(),
    ...overrides,
  });

  beforeEach(async () => {
    jest.clearAllMocks();

    mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
    mockNotifications.send.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        PlanCalendarWorker,
        { provide: getModelToken(ContentPlan), useValue: mockPlanModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: CalendarPlannerService, useValue: mockCalendarPlanner },
        { provide: IntelligentSchedulerService, useValue: mockIntelligentScheduler },
        { provide: PlannedPostGeneratorService, useValue: mockPlannedPostGen },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    worker = module.get(PlanCalendarWorker);
  });

  it('uses CalendarPlannerService for manual mode', async () => {
    const plan = fakePlan({ schedulingMode: SchedulingMode.MANUAL });
    mockPlanModel.findByPk.mockResolvedValue(plan);
    mockCalendarPlanner.plan.mockResolvedValue([{ topic: 'A', angle: 'B' }]);
    mockPlannedPostGen.generateWithTopics.mockResolvedValue(5);

    await worker.process(fakeJob());

    expect(mockCalendarPlanner.plan).toHaveBeenCalledWith(plan, 10);
    expect(mockIntelligentScheduler.plan).not.toHaveBeenCalled();
    expect(plan.update).toHaveBeenCalledWith({ status: 'active' });
  });

  it('uses IntelligentSchedulerService for intelligent mode', async () => {
    const plan = fakePlan({ schedulingMode: SchedulingMode.INTELLIGENT });
    mockPlanModel.findByPk.mockResolvedValue(plan);
    mockIntelligentScheduler.plan.mockResolvedValue([
      { scheduledFor: new Date(), topic: 'X', angle: 'Y', platform: 'facebook' },
    ]);
    mockPlannedPostGen.generateFromIntelligentPlan.mockResolvedValue(3);

    await worker.process(fakeJob());

    expect(mockIntelligentScheduler.plan).toHaveBeenCalledWith(plan, 10);
    expect(mockCalendarPlanner.plan).not.toHaveBeenCalled();
  });

  it('falls back to algorithmic when AI returns nothing', async () => {
    const plan = fakePlan();
    mockPlanModel.findByPk.mockResolvedValue(plan);
    mockCalendarPlanner.plan.mockResolvedValue([]);
    mockPlannedPostGen.generateAlgorithmic.mockResolvedValue(7);

    await worker.process(fakeJob());

    expect(mockPlannedPostGen.generateAlgorithmic).toHaveBeenCalledWith(plan);
  });

  it('sends a notification after planning', async () => {
    const plan = fakePlan();
    mockPlanModel.findByPk.mockResolvedValue(plan);
    mockCalendarPlanner.plan.mockResolvedValue([{ topic: 'A', angle: 'B' }]);
    mockPlannedPostGen.generateWithTopics.mockResolvedValue(5);

    await worker.process(fakeJob());

    expect(mockNotifications.send).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'calendar_ready',
        metadata: expect.objectContaining({ postCount: 5 }),
      }),
    );
  });

  it('throws when plan not found', async () => {
    mockPlanModel.findByPk.mockResolvedValue(null);

    await expect(worker.process(fakeJob())).rejects.toThrow(
      'ContentPlan plan-1 not found',
    );
  });
});
