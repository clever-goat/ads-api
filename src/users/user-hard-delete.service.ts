import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectConnection, InjectModel } from '@nestjs/sequelize';
import { ConfigService } from '@nestjs/config';
import { Sequelize, Op } from 'sequelize';
import { createClient } from '@supabase/supabase-js';
import { subDays } from 'date-fns';
import { UserDeletion } from './user-deletion.model';
import { Organization } from '../organizations/organization.model';
import { OrganizationMember } from '../organizations/organization-member.model';
import { GroupMember } from '../groups/group-member.model';
import { AppLoggerService } from '../app-logger/app-logger.service';

const GRACE_PERIOD_DAYS = 30;

/**
 * Worker cron: hard-deletes users whose deletion request has sat through the
 * 30-day grace period. Owned orgs are destroyed (cascade removes groups, posts,
 * social_connections, usage_events, media_assets, brand_identities, etc.).
 * Authorship columns in other orgs (posts.created_by, post_revisions.editor_user_id,
 * usage_events.user_id, …) are nulled so those records remain legally intact.
 *
 * NAV-side invariant: invoices are never deleted here — retained for 8 years
 * per Szt. 169. §; the billing_profile lives on the organization, not the user.
 */
@Injectable()
export class UserHardDeleteService {
  private readonly logger = new Logger(UserHardDeleteService.name);

  constructor(
    @InjectModel(UserDeletion)
    private readonly deletionModel: typeof UserDeletion,
    @InjectModel(Organization)
    private readonly orgModel: typeof Organization,
    @InjectModel(OrganizationMember)
    private readonly orgMemberModel: typeof OrganizationMember,
    @InjectModel(GroupMember)
    private readonly groupMemberModel: typeof GroupMember,
    @InjectConnection() private readonly sequelize: Sequelize,
    private readonly config: ConfigService,
    private readonly appLogger: AppLoggerService,
  ) {}

  @Cron('15 3 * * *', { name: 'user-hard-delete', timeZone: 'UTC' })
  async runCleanup(): Promise<void> {
    const cutoff = subDays(new Date(), GRACE_PERIOD_DAYS);
    const pending = await this.deletionModel.findAll({
      where: {
        requestedAt: { [Op.lt]: cutoff },
        anonymizedAt: { [Op.is]: null },
      },
      limit: 100,
    });

    if (pending.length === 0) return;
    this.logger.log(`Hard-deleting ${pending.length} expired user(s)`);

    for (const row of pending) {
      try {
        await this.hardDeleteUser(row.userId);
        await row.update({ anonymizedAt: new Date() });
        void this.appLogger.log({
          module: 'users',
          action: 'hard_delete_done',
          userId: row.userId,
        });
      } catch (err) {
        this.logger.error(
          `Hard-delete failed for user ${row.userId}: ${(err as Error).message}`,
        );
        void this.appLogger.log({
          module: 'users',
          action: 'hard_delete_failed',
          level: 'error',
          userId: row.userId,
          data: { error: (err as Error).message },
        });
      }
    }
  }

  private async hardDeleteUser(userId: string): Promise<void> {
    // 1. Destroy every organization the user owns — cascade handles groups,
    //    posts, social_connections, brand_identities, content_plans,
    //    media_assets, usage_events, etc. within that org.
    const ownedOrgs = await this.orgModel.findAll({
      where: { ownerUserId: userId },
    });
    for (const org of ownedOrgs) {
      await this.orgMemberModel.destroy({ where: { organizationId: org.id } });
      await org.destroy();
    }

    // 2. Drop memberships in orgs the user doesn't own.
    await this.orgMemberModel.destroy({ where: { userId } });
    await this.groupMemberModel.destroy({ where: { userId } });

    // 3. Anonymize authorship in records that outlive the user.
    //    Raw SQL — these tables have no ON DELETE SET NULL FK because user_id
    //    points at auth.users (Supabase-managed) and can't reference it.
    const q = this.sequelize.query.bind(this.sequelize);
    await q('UPDATE posts SET created_by = NULL WHERE created_by = :userId', {
      replacements: { userId },
    });
    await q(
      'UPDATE post_revisions SET editor_user_id = NULL WHERE editor_user_id = :userId',
      { replacements: { userId } },
    );
    await q(
      'UPDATE content_plans SET created_by = NULL WHERE created_by = :userId',
      { replacements: { userId } },
    );
    await q(
      'UPDATE media_assets SET created_by = NULL WHERE created_by = :userId',
      { replacements: { userId } },
    );
    await q('UPDATE usage_events SET user_id = NULL WHERE user_id = :userId', {
      replacements: { userId },
    });
    await q(
      'DELETE FROM notification_preferences WHERE user_id = :userId',
      { replacements: { userId } },
    );
    await q('DELETE FROM notifications WHERE user_id = :userId', {
      replacements: { userId },
    });
    await q('DELETE FROM feedback WHERE user_id = :userId', {
      replacements: { userId },
    });

    // 4. Remove from Supabase Auth so the identity is gone upstream too.
    const supabase = createClient(
      this.config.get<string>('SUPABASE_URL')!,
      this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const { error } = await supabase.auth.admin.deleteUser(userId);
    if (error && !/not[_\s]?found/i.test(error.message)) {
      throw new Error(`Supabase deleteUser failed: ${error.message}`);
    }
  }
}
