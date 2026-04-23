import { Injectable, Logger, ConflictException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { UserDeletion } from './user-deletion.model';

/**
 * GDPR 17. cikk ("törléshez való jog") — user-initiated account deletion.
 *
 * Flow: user hits DELETE /users/me → we insert user_deletions row and
 * sign out all Supabase sessions immediately. A worker cron (see
 * UserHardDeleteService) actually cascades + hard-deletes after 30 days.
 */
@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectModel(UserDeletion)
    private readonly deletionModel: typeof UserDeletion,
    private readonly config: ConfigService,
  ) {}

  async requestDeletion(
    userId: string,
    email: string | null,
    reason: string | null = null,
  ): Promise<{ requestedAt: Date; hardDeleteAt: Date }> {
    const existing = await this.deletionModel.findOne({ where: { userId } });
    if (existing && !existing.anonymizedAt) {
      throw new ConflictException('Deletion already requested');
    }

    const row = await this.deletionModel.create({ userId, email, reason });

    // Invalidate every active session so the user is logged out on all devices.
    const supabase = createClient(
      this.config.get<string>('SUPABASE_URL')!,
      this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const { error } = await supabase.auth.admin.signOut(userId, 'global');
    if (error) {
      // Non-fatal: the DB row is what matters for the cron.
      this.logger.warn(`signOut failed for user ${userId}: ${error.message}`);
    }

    const hardDeleteAt = new Date(row.requestedAt);
    hardDeleteAt.setDate(hardDeleteAt.getDate() + 30);

    return { requestedAt: row.requestedAt, hardDeleteAt };
  }
}
