import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/sequelize';
import { Op, fn, col, literal } from 'sequelize';
import { Notification } from './notification.model';
import { NotificationPreference } from './notification-preference.model';
import { OrganizationMember } from '../organizations/organization-member.model';
import { GroupMember } from '../groups/group-member.model';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';
import { EmailService } from '../email/email.service';
import { buildNotificationEmail } from '../email/email-templates';
import { resolveNotificationText } from './notification-i18n';

/** Sequelize literal for "userId is NOT in read_by array" */
function unreadCondition(userId: string) {
  return literal(`NOT (read_by @> ARRAY['${userId}']::uuid[])`);
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectModel(Notification) private notificationModel: typeof Notification,
    @InjectModel(NotificationPreference) private prefModel: typeof NotificationPreference,
    @InjectModel(OrganizationMember) private memberModel: typeof OrganizationMember,
    @InjectModel(GroupMember) private groupMemberModel: typeof GroupMember,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
  ) {}

  // ── Write ───────────────────────────────────────────────────────────

  async send(dto: CreateNotificationDto): Promise<Notification> {
    // Resolve English fallback for title/body (stored for audit + API consumers)
    const title = resolveNotificationText(dto.titleKey, dto.titleVars, 'en');
    const body = dto.bodyKey
      ? resolveNotificationText(dto.bodyKey, dto.bodyVars, 'en')
      : null;

    const notification = await this.notificationModel.create({
      orgId: dto.orgId,
      userId: dto.userId ?? null,
      groupId: dto.groupId ?? null,
      category: dto.category,
      title,
      titleKey: dto.titleKey,
      titleVars: dto.titleVars ?? {},
      body,
      bodyKey: dto.bodyKey ?? null,
      bodyVars: dto.bodyVars ?? {},
      metadata: dto.metadata ?? {},
    });

    // Fire-and-forget: enqueue locale-aware emails
    this.enqueueEmails(dto).catch((err) =>
      this.logger.error('Failed to enqueue notification emails', err),
    );

    return notification;
  }

  // ── Email (locale-aware) ────────────────────────────────────────────

  private async enqueueEmails(dto: CreateNotificationDto): Promise<void> {
    let recipientUserIds = await this.getEmailRecipients(dto.orgId, dto.category);
    if (recipientUserIds.length === 0) return;

    // Group scope filter
    if (dto.groupId) {
      const groupMemberIds = await this.getGroupMemberIds(dto.groupId);
      recipientUserIds = recipientUserIds.filter((id) => groupMemberIds.has(id));
      if (recipientUserIds.length === 0) return;
    }

    // Personal scope filter
    if (dto.userId) {
      recipientUserIds = recipientUserIds.filter((id) => id === dto.userId);
      if (recipientUserIds.length === 0) return;
    }

    // Get email addresses + locale per user
    const members = await this.memberModel.findAll({
      where: {
        organizationId: dto.orgId,
        userId: { [Op.in]: recipientUserIds },
      },
      attributes: ['userId', 'email'],
    });

    // Get locale for each recipient
    const localeMap = await this.getUserLocales(
      dto.orgId,
      recipientUserIds,
    );

    // Build per-locale email and enqueue
    for (const member of members) {
      if (!member.email) continue;
      const locale = localeMap.get(member.userId) ?? 'en';
      const localizedTitle = resolveNotificationText(dto.titleKey, dto.titleVars, locale);
      const localizedBody = dto.bodyKey
        ? resolveNotificationText(dto.bodyKey, dto.bodyVars, locale)
        : undefined;
      const dashboardUrl = this.configService.get<string>('DASHBOARD_URL', 'https://app.goatpilot.hu');
      const { subject, html } = buildNotificationEmail(localizedTitle, localizedBody, dto.metadata, dashboardUrl);
      this.emailService.enqueue({ to: member.email, subject, html });
    }
  }

  private async getUserLocales(
    orgId: string,
    userIds: string[],
  ): Promise<Map<string, string>> {
    // Get one preference row per user to read locale
    const prefs = await this.prefModel.findAll({
      where: { orgId, userId: { [Op.in]: userIds } },
      attributes: ['userId', 'locale'],
      group: ['userId', 'locale', 'id'],
    });
    const map = new Map<string, string>();
    for (const p of prefs) {
      if (!map.has(p.userId)) {
        map.set(p.userId, p.locale ?? 'en');
      }
    }
    return map;
  }

  // ── Read (preference + group filtered) ──────────────────────────────

  private async getDisabledCategories(orgId: string, userId: string): Promise<string[]> {
    const disabled = await this.prefModel.findAll({
      where: { orgId, userId, webEnabled: false },
      attributes: ['category'],
    });
    return disabled.map((p) => p.category);
  }

  private async getUserGroupIds(userId: string): Promise<Set<string>> {
    const memberships = await this.groupMemberModel.findAll({
      where: { userId },
      attributes: ['groupId'],
    });
    return new Set(memberships.map((m) => m.groupId));
  }

  private async getGroupMemberIds(groupId: string): Promise<Set<string>> {
    const members = await this.groupMemberModel.findAll({
      where: { groupId },
      attributes: ['userId'],
    });
    return new Set(members.map((m) => m.userId));
  }

  async findByOrg(
    orgId: string,
    userId: string,
    page = 1,
    limit = 25,
  ): Promise<{ rows: Notification[]; count: number }> {
    const offset = (page - 1) * limit;
    const [disabledCategories, userGroupIds] = await Promise.all([
      this.getDisabledCategories(orgId, userId),
      this.getUserGroupIds(userId),
    ]);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {
      orgId,
      [Op.or]: [{ userId: null }, { userId }],
    };

    if (disabledCategories.length > 0) {
      where.category = { [Op.notIn]: disabledCategories };
    }

    const groupArray = Array.from(userGroupIds);
    if (groupArray.length > 0) {
      where[Op.and] = [
        { [Op.or]: [{ groupId: null }, { groupId: { [Op.in]: groupArray } }] },
      ];
    } else {
      where.groupId = null;
    }

    return this.notificationModel.findAndCountAll({
      where,
      order: [['created_at', 'DESC']],
      limit,
      offset,
    });
  }

  async markAsRead(id: string, userId: string): Promise<void> {
    await this.notificationModel.update(
      { readBy: fn('array_append', col('read_by'), userId) },
      { where: { id, [Op.and]: [unreadCondition(userId)] } },
    );
  }

  async markAllAsRead(orgId: string, userId: string): Promise<void> {
    await this.notificationModel.update(
      { readBy: fn('array_append', col('read_by'), userId) },
      {
        where: {
          orgId,
          [Op.or]: [{ userId: null }, { userId }],
          [Op.and]: [unreadCondition(userId)],
        },
      },
    );
  }

  async unreadCount(orgId: string, userId: string): Promise<number> {
    const [disabledCategories, userGroupIds] = await Promise.all([
      this.getDisabledCategories(orgId, userId),
      this.getUserGroupIds(userId),
    ]);

    const groupArray = Array.from(userGroupIds);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {
      orgId,
      [Op.or]: [{ userId: null }, { userId }],
    };

    if (disabledCategories.length > 0) {
      where.category = { [Op.notIn]: disabledCategories };
    }

    const andConditions: unknown[] = [unreadCondition(userId)];
    if (groupArray.length > 0) {
      andConditions.push({ [Op.or]: [{ groupId: null }, { groupId: { [Op.in]: groupArray } }] });
    } else {
      where.groupId = null;
    }
    where[Op.and] = andConditions;

    return this.notificationModel.count({ where });
  }

  // ── Preferences ─────────────────────────────────────────────────────

  async getPreferences(orgId: string, userId: string): Promise<NotificationPreference[]> {
    return this.prefModel.findAll({
      where: { orgId, userId },
      order: [['category', 'ASC']],
    });
  }

  async updatePreferences(
    orgId: string,
    userId: string,
    dto: UpdatePreferencesDto,
  ): Promise<NotificationPreference[]> {
    for (const pref of dto.preferences) {
      await this.prefModel.upsert({
        userId,
        orgId,
        category: pref.category,
        webEnabled: pref.webEnabled,
        emailEnabled: pref.emailEnabled,
      });
    }
    return this.getPreferences(orgId, userId);
  }

  async updateLocale(orgId: string, userId: string, locale: string): Promise<void> {
    await this.prefModel.update(
      { locale },
      { where: { orgId, userId } },
    );
  }

  async getUserLocale(orgId: string, userId: string): Promise<string> {
    const pref = await this.prefModel.findOne({
      where: { orgId, userId },
      attributes: ['locale'],
    });
    return pref?.locale ?? 'en';
  }

  async getEmailRecipients(orgId: string, category: string): Promise<string[]> {
    const prefs = await this.prefModel.findAll({
      where: { orgId, category, emailEnabled: true },
      attributes: ['userId'],
    });
    return prefs.map((p) => p.userId);
  }
}
