import { getModelToken } from '@nestjs/sequelize';
import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from '../../../src/notifications/notifications.service';
import { Notification, NotificationCategory } from '../../../src/notifications/notification.model';
import { NotificationPreference } from '../../../src/notifications/notification-preference.model';
import { OrganizationMember } from '../../../src/organizations/organization-member.model';
import { GroupMember } from '../../../src/groups/group-member.model';
import { EmailService } from '../../../src/email/email.service';
import { ConfigService } from '@nestjs/config';

const mockNotificationModel = {
  create: jest.fn(),
  findAndCountAll: jest.fn(),
  update: jest.fn(),
  count: jest.fn(),
};

const mockPrefModel = {
  findAll: jest.fn().mockResolvedValue([]),
  findOne: jest.fn().mockResolvedValue(null),
  upsert: jest.fn(),
  update: jest.fn().mockResolvedValue([0]),
};

const mockMemberModel = {
  findAll: jest.fn().mockResolvedValue([]),
};

const mockGroupMemberModel = {
  findAll: jest.fn().mockResolvedValue([]),
};

const mockEmailService = {
  enqueue: jest.fn(),
  enqueueBatch: jest.fn(),
};

const mockConfigService = {
  get: jest.fn((key: string, def?: unknown) => {
    if (key === 'DASHBOARD_URL') return 'https://app.test.local';
    return def;
  }),
};

describe('NotificationsService', () => {
  let service: NotificationsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getModelToken(Notification), useValue: mockNotificationModel },
        { provide: getModelToken(NotificationPreference), useValue: mockPrefModel },
        { provide: getModelToken(OrganizationMember), useValue: mockMemberModel },
        { provide: getModelToken(GroupMember), useValue: mockGroupMemberModel },
        { provide: EmailService, useValue: mockEmailService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
    jest.clearAllMocks();
  });

  describe('send', () => {
    it('creates an org-wide notification with resolved English title', async () => {
      const dto = {
        orgId: 'org-1',
        category: NotificationCategory.POST_NEEDS_REVIEW,
        titleKey: 'post_needs_review.title',
        titleVars: {},
        bodyKey: 'post_needs_review.body',
        bodyVars: { preview: 'AI marketing tippek' },
        metadata: { postId: 'post-1' },
      };
      mockNotificationModel.create.mockResolvedValue({ id: 'n-1' });

      const result = await service.send(dto);

      expect(mockNotificationModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          userId: null,
          groupId: null,
          category: NotificationCategory.POST_NEEDS_REVIEW,
          title: 'Post waiting for approval',
          titleKey: 'post_needs_review.title',
          body: "A new post needs your review: 'AI marketing tippek'",
          metadata: { postId: 'post-1' },
        }),
      );
      expect(result.id).toBe('n-1');
    });

    it('creates a personal notification with userId', async () => {
      const dto = {
        orgId: 'org-1',
        userId: 'user-1',
        category: NotificationCategory.MEMBER_INVITED,
        titleKey: 'member_invited.title',
        titleVars: { email: 'john@example.com' },
      };
      mockNotificationModel.create.mockResolvedValue({ id: 'n-2' });

      await service.send(dto);

      expect(mockNotificationModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          titleKey: 'member_invited.title',
          title: 'john@example.com was invited to the team',
        }),
      );
    });

    it('defaults body and metadata when not provided', async () => {
      const dto = {
        orgId: 'org-1',
        category: NotificationCategory.SYSTEM,
        titleKey: 'system.title',
        titleVars: { title: 'Maintenance' },
      };
      mockNotificationModel.create.mockResolvedValue({ id: 'n-3' });

      await service.send(dto);

      expect(mockNotificationModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ body: null, metadata: {} }),
      );
    });

    it('resolves calendar_ready notification', async () => {
      const dto = {
        orgId: 'org-1',
        category: NotificationCategory.CALENDAR_READY,
        titleKey: 'calendar_ready.title',
        titleVars: { name: 'Test campaign' },
        bodyKey: 'calendar_ready.body',
        bodyVars: { count: '12' },
      };
      mockNotificationModel.create.mockResolvedValue({ id: 'n-4' });

      await service.send(dto);

      expect(mockNotificationModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Calendar ready for 'Test campaign'",
          body: '12 posts have been planned for your campaign.',
        }),
      );
    });
  });

  describe('findByOrg', () => {
    it('returns paginated org-wide and personal notifications', async () => {
      const rows = [{ id: 'n-1' }, { id: 'n-2' }];
      mockNotificationModel.findAndCountAll.mockResolvedValue({ rows, count: 2 });

      const result = await service.findByOrg('org-1', 'user-1', 1, 25);

      expect(result.rows).toEqual(rows);
      expect(result.count).toBe(2);
      expect(mockNotificationModel.findAndCountAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ orgId: 'org-1' }),
          limit: 25,
          offset: 0,
        }),
      );
    });

    it('calculates correct offset for page 2', async () => {
      mockNotificationModel.findAndCountAll.mockResolvedValue({ rows: [], count: 0 });

      await service.findByOrg('org-1', 'user-1', 2, 10);

      expect(mockNotificationModel.findAndCountAll).toHaveBeenCalledWith(
        expect.objectContaining({ offset: 10, limit: 10 }),
      );
    });
  });

  describe('markAsRead', () => {
    it('calls update with array_append', async () => {
      mockNotificationModel.update.mockResolvedValue([1]);

      await service.markAsRead('n-1', 'user-1');

      expect(mockNotificationModel.update).toHaveBeenCalledWith(
        expect.objectContaining({ readBy: expect.anything() }),
        expect.objectContaining({
          where: expect.objectContaining({ id: 'n-1' }),
        }),
      );
    });
  });

  describe('markAllAsRead', () => {
    it('updates all unread notifications for user in org', async () => {
      mockNotificationModel.update.mockResolvedValue([5]);

      await service.markAllAsRead('org-1', 'user-1');

      expect(mockNotificationModel.update).toHaveBeenCalledWith(
        expect.objectContaining({ readBy: expect.anything() }),
        expect.objectContaining({
          where: expect.objectContaining({ orgId: 'org-1' }),
        }),
      );
    });
  });

  describe('unreadCount', () => {
    it('returns count of unread notifications', async () => {
      mockNotificationModel.count.mockResolvedValue(3);

      const result = await service.unreadCount('org-1', 'user-1');

      expect(result).toBe(3);
      expect(mockNotificationModel.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ orgId: 'org-1' }),
        }),
      );
    });

    it('returns 0 when no unread notifications', async () => {
      mockNotificationModel.count.mockResolvedValue(0);

      const result = await service.unreadCount('org-1', 'user-1');

      expect(result).toBe(0);
    });

    it('excludes disabled categories', async () => {
      mockPrefModel.findAll.mockImplementation(({ where }: any) => {
        if (where.webEnabled === false) {
          return [{ category: 'system' }];
        }
        return [];
      });
      mockGroupMemberModel.findAll.mockResolvedValue([]);
      mockNotificationModel.count.mockResolvedValue(2);

      const result = await service.unreadCount('org-1', 'user-1');

      expect(result).toBe(2);
    });

    it('filters by user group membership', async () => {
      mockPrefModel.findAll.mockResolvedValue([]);
      mockGroupMemberModel.findAll.mockImplementation(({ where }: any) => {
        if (where.userId) return [{ groupId: 'grp-1' }, { groupId: 'grp-2' }];
        return [];
      });
      mockNotificationModel.count.mockResolvedValue(5);

      const result = await service.unreadCount('org-1', 'user-1');

      expect(result).toBe(5);
    });
  });

  describe('findByOrg - advanced filtering', () => {
    it('excludes disabled categories from results', async () => {
      mockPrefModel.findAll.mockImplementation(({ where }: any) => {
        if (where.webEnabled === false) {
          return [{ category: 'system' }];
        }
        return [];
      });
      mockGroupMemberModel.findAll.mockResolvedValue([]);
      mockNotificationModel.findAndCountAll.mockResolvedValue({ rows: [], count: 0 });

      await service.findByOrg('org-1', 'user-1');

      const call = mockNotificationModel.findAndCountAll.mock.calls[0][0];
      expect(call.where.category).toBeDefined();
    });

    it('includes group filter when user has groups', async () => {
      mockPrefModel.findAll.mockResolvedValue([]);
      mockGroupMemberModel.findAll.mockImplementation(({ where }: any) => {
        if (where.userId) return [{ groupId: 'grp-1' }];
        return [];
      });
      mockNotificationModel.findAndCountAll.mockResolvedValue({ rows: [], count: 0 });

      await service.findByOrg('org-1', 'user-1');

      expect(mockNotificationModel.findAndCountAll).toHaveBeenCalled();
    });
  });

  describe('preferences', () => {
    it('returns preferences for user', async () => {
      const prefs = [
        { category: 'post_needs_review', webEnabled: true, emailEnabled: true },
        { category: 'system', webEnabled: false, emailEnabled: false },
      ];
      mockPrefModel.findAll.mockResolvedValue(prefs);

      const result = await service.getPreferences('org-1', 'user-1');

      expect(result).toEqual(prefs);
      expect(mockPrefModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { orgId: 'org-1', userId: 'user-1' },
        }),
      );
    });

    it('upserts preferences for each category', async () => {
      mockPrefModel.findAll.mockResolvedValue([]);
      mockPrefModel.upsert.mockResolvedValue([{}, true]);

      await service.updatePreferences('org-1', 'user-1', {
        preferences: [
          { category: 'system', webEnabled: false, emailEnabled: false },
          { category: 'post_needs_review', webEnabled: true, emailEnabled: true },
        ],
      });

      expect(mockPrefModel.upsert).toHaveBeenCalledTimes(2);
      expect(mockPrefModel.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          orgId: 'org-1',
          category: 'system',
          webEnabled: false,
        }),
      );
    });

    it('returns user locale', async () => {
      mockPrefModel.findOne.mockResolvedValue({ locale: 'hu' });

      const result = await service.getUserLocale('org-1', 'user-1');

      expect(result).toBe('hu');
    });

    it('returns default locale when no preference', async () => {
      mockPrefModel.findOne.mockResolvedValue(null);

      const result = await service.getUserLocale('org-1', 'user-1');

      expect(result).toBe('en');
    });

    it('updates locale for all user preferences', async () => {
      mockPrefModel.update.mockResolvedValue([2]);

      await service.updateLocale('org-1', 'user-1', 'hu');

      expect(mockPrefModel.update).toHaveBeenCalledWith(
        { locale: 'hu' },
        { where: { orgId: 'org-1', userId: 'user-1' } },
      );
    });

    it('returns email recipients for a category', async () => {
      mockPrefModel.findAll.mockResolvedValue([
        { userId: 'u-1' },
        { userId: 'u-2' },
      ]);

      const result = await service.getEmailRecipients('org-1', 'post_needs_review');

      expect(result).toEqual(['u-1', 'u-2']);
      expect(mockPrefModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { orgId: 'org-1', category: 'post_needs_review', emailEnabled: true },
        }),
      );
    });
  });

  describe('enqueueEmails (via send)', () => {
    it('enqueues emails to recipients with correct locale', async () => {
      // Setup: email recipients exist
      mockPrefModel.findAll.mockImplementation(({ where }: any) => {
        if (where.emailEnabled) return [{ userId: 'u-1' }];
        if (where.locale !== undefined) return [{ userId: 'u-1', locale: 'hu' }];
        return [];
      });
      mockMemberModel.findAll.mockResolvedValue([
        { userId: 'u-1', email: 'user@test.com' },
      ]);
      mockNotificationModel.create.mockResolvedValue({ id: 'n-1' });

      await service.send({
        orgId: 'org-1',
        category: NotificationCategory.POST_NEEDS_REVIEW,
        titleKey: 'post_needs_review.title',
        bodyKey: 'post_needs_review.body',
        bodyVars: { preview: 'Test' },
      });

      // Wait for fire-and-forget promise
      await new Promise((r) => setTimeout(r, 50));

      expect(mockEmailService.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'user@test.com',
        }),
      );
    });

    it('skips email when no recipients', async () => {
      mockPrefModel.findAll.mockResolvedValue([]);
      mockNotificationModel.create.mockResolvedValue({ id: 'n-1' });

      await service.send({
        orgId: 'org-1',
        category: NotificationCategory.SYSTEM,
        titleKey: 'system.title',
        titleVars: { title: 'Test' },
      });

      await new Promise((r) => setTimeout(r, 50));

      expect(mockEmailService.enqueue).not.toHaveBeenCalled();
    });

    it('filters recipients by groupId scope', async () => {
      mockPrefModel.findAll.mockImplementation(({ where }: any) => {
        if (where.emailEnabled) return [{ userId: 'u-1' }, { userId: 'u-2' }];
        return [];
      });
      // Only u-1 is in the group
      mockGroupMemberModel.findAll.mockResolvedValue([{ userId: 'u-1' }]);
      mockMemberModel.findAll.mockResolvedValue([
        { userId: 'u-1', email: 'u1@test.com' },
      ]);
      mockNotificationModel.create.mockResolvedValue({ id: 'n-1' });

      await service.send({
        orgId: 'org-1',
        groupId: 'grp-1',
        category: NotificationCategory.POST_NEEDS_REVIEW,
        titleKey: 'post_needs_review.title',
      });

      await new Promise((r) => setTimeout(r, 50));

      expect(mockEmailService.enqueue).toHaveBeenCalledTimes(1);
      expect(mockEmailService.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'u1@test.com' }),
      );
    });

    it('filters recipients by userId scope', async () => {
      mockPrefModel.findAll.mockImplementation(({ where }: any) => {
        if (where.emailEnabled) return [{ userId: 'u-1' }, { userId: 'u-2' }];
        return [];
      });
      mockMemberModel.findAll.mockResolvedValue([
        { userId: 'u-2', email: 'u2@test.com' },
      ]);
      mockNotificationModel.create.mockResolvedValue({ id: 'n-1' });

      await service.send({
        orgId: 'org-1',
        userId: 'u-2',
        category: NotificationCategory.MEMBER_INVITED,
        titleKey: 'member_invited.title',
        titleVars: { email: 'u2@test.com' },
      });

      await new Promise((r) => setTimeout(r, 50));

      expect(mockEmailService.enqueue).toHaveBeenCalledTimes(1);
    });
  });
});
