import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { PostReminderService } from '../../../src/post-lifecycle/post-reminder.service';
import { Post, PostStatus } from '../../../src/posts/post.model';
import { Group } from '../../../src/groups/group.model';
import { NotificationsService } from '../../../src/notifications/notifications.service';
import { NotificationCategory } from '../../../src/notifications/notification.model';
import { AppLoggerService } from '../../../src/app-logger/app-logger.service';

describe('PostReminderService', () => {
  let service: PostReminderService;
  const mockPostModel = { findAll: jest.fn() };
  const mockGroupModel = { findByPk: jest.fn() };
  const mockNotifications = { send: jest.fn() };
  const mockAppLogger = { log: jest.fn() };

  const origAppRole = process.env.APP_ROLE;

  beforeEach(async () => {
    jest.clearAllMocks();
    // Force worker mode — without APP_ROLE=worker the cron is a no-op and
    // every test would trivially pass for the wrong reason.
    process.env.APP_ROLE = 'worker';

    mockNotifications.send.mockResolvedValue(undefined);
    mockAppLogger.log.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        PostReminderService,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: NotificationsService, useValue: mockNotifications },
        { provide: AppLoggerService, useValue: mockAppLogger },
      ],
    }).compile();

    service = module.get(PostReminderService);
  });

  afterEach(() => {
    if (origAppRole === undefined) delete process.env.APP_ROLE;
    else process.env.APP_ROLE = origAppRole;
  });

  it('no-ops when not running in the worker process', async () => {
    process.env.APP_ROLE = 'api';
    await service.handleReminder();
    expect(mockPostModel.findAll).not.toHaveBeenCalled();
    expect(mockNotifications.send).not.toHaveBeenCalled();
  });

  it('does nothing when no needs_review posts are old enough', async () => {
    mockPostModel.findAll.mockResolvedValue([]);
    await service.handleReminder();
    expect(mockNotifications.send).not.toHaveBeenCalled();
  });

  it('filters posts on status=needs_review and age >= 6h', async () => {
    mockPostModel.findAll.mockResolvedValue([]);
    await service.handleReminder();

    const call = mockPostModel.findAll.mock.calls[0][0];
    expect(call.where.status).toBe(PostStatus.NEEDS_REVIEW);
    // Age cutoff must be ~6h behind now — allow a couple seconds of slack.
    const cutoffSymbol = Object.getOwnPropertySymbols(call.where.updatedAt)[0];
    const cutoff: Date = call.where.updatedAt[cutoffSymbol];
    const ageMs = Date.now() - cutoff.getTime();
    expect(ageMs).toBeGreaterThan(5 * 60 * 60 * 1000); // > 5h
    expect(ageMs).toBeLessThan(7 * 60 * 60 * 1000);    // < 7h
  });

  it('sends one summary per group with count + oldestHours', async () => {
    const now = Date.now();
    const twentyHoursAgo = new Date(now - 20 * 60 * 60 * 1000);
    const twoDaysAgo = new Date(now - 48 * 60 * 60 * 1000);

    mockPostModel.findAll.mockResolvedValue([
      { groupId: 'grp-A', updatedAt: twentyHoursAgo },
      { groupId: 'grp-A', updatedAt: twoDaysAgo },   // older → sets oldestHours
      { groupId: 'grp-A', updatedAt: twentyHoursAgo },
      { groupId: 'grp-B', updatedAt: twentyHoursAgo },
    ]);

    mockGroupModel.findByPk.mockImplementation((id: string) =>
      Promise.resolve({ id, organizationId: `org-${id}` }),
    );

    await service.handleReminder();

    expect(mockNotifications.send).toHaveBeenCalledTimes(2);

    const grpACall = mockNotifications.send.mock.calls.find(
      (c) => c[0].groupId === 'grp-A',
    )![0];
    expect(grpACall).toMatchObject({
      orgId: 'org-grp-A',
      groupId: 'grp-A',
      category: NotificationCategory.POST_NEEDS_REVIEW,
      titleKey: 'post_needs_review_reminder.title',
      bodyKey: 'post_needs_review_reminder.body',
      titleVars: { count: '3' },
      bodyVars: expect.objectContaining({ count: '3' }),
      metadata: expect.objectContaining({ kind: 'reminder', count: 3 }),
    });

    // Oldest post is 48h old → oldestHours should round to ~48
    const oldestHours = Number(grpACall.bodyVars.oldestHours);
    expect(oldestHours).toBeGreaterThanOrEqual(47);
    expect(oldestHours).toBeLessThanOrEqual(49);
  });

  it('skips a group whose lookup fails but still sends to the others', async () => {
    mockPostModel.findAll.mockResolvedValue([
      { groupId: 'grp-A', updatedAt: new Date(Date.now() - 20 * 60 * 60 * 1000) },
      { groupId: 'grp-B', updatedAt: new Date(Date.now() - 20 * 60 * 60 * 1000) },
    ]);
    mockGroupModel.findByPk.mockImplementation((id: string) =>
      id === 'grp-A' ? Promise.resolve(null) : Promise.resolve({ id, organizationId: 'org-B' }),
    );

    await service.handleReminder();

    expect(mockNotifications.send).toHaveBeenCalledTimes(1);
    expect(mockNotifications.send).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: 'grp-B' }),
    );
  });

  it('swallows notification errors so one bad group does not break the run', async () => {
    mockPostModel.findAll.mockResolvedValue([
      { groupId: 'grp-A', updatedAt: new Date(Date.now() - 20 * 60 * 60 * 1000) },
      { groupId: 'grp-B', updatedAt: new Date(Date.now() - 20 * 60 * 60 * 1000) },
    ]);
    mockGroupModel.findByPk.mockImplementation((id: string) =>
      Promise.resolve({ id, organizationId: `org-${id}` }),
    );
    mockNotifications.send.mockImplementationOnce(() => Promise.reject(new Error('db down')));

    await expect(service.handleReminder()).resolves.toBeUndefined();
    expect(mockNotifications.send).toHaveBeenCalledTimes(2);
  });
});
