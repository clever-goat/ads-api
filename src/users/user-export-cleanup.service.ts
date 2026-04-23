import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { UserExport, UserExportStatus } from './user-export.model';
import { USER_EXPORTS_BUCKET } from './users.constants';

/**
 * Removes ready exports whose 30-day window has closed. Runs in the worker
 * process alongside the other retention crons.
 */
@Injectable()
export class UserExportCleanupService {
  private readonly logger = new Logger(UserExportCleanupService.name);
  private readonly supabase: SupabaseClient | null = null;

  constructor(
    @InjectModel(UserExport)
    private readonly exportModel: typeof UserExport,
    config: ConfigService,
  ) {
    const url = config.get<string>('SUPABASE_URL');
    const key = config.get<string>('SUPABASE_SERVICE_ROLE_KEY');
    if (url && key) this.supabase = createClient(url, key);
  }

  @Cron('30 3 * * *', { name: 'user-export-cleanup', timeZone: 'UTC' })
  async run(): Promise<void> {
    const expired = await this.exportModel.findAll({
      where: {
        status: UserExportStatus.READY,
        expiresAt: { [Op.lt]: new Date() },
      },
      limit: 200,
    });
    if (expired.length === 0) return;

    this.logger.log(`Expiring ${expired.length} user export(s)`);
    for (const row of expired) {
      if (row.storagePath && this.supabase) {
        const { error } = await this.supabase.storage
          .from(USER_EXPORTS_BUCKET)
          .remove([row.storagePath]);
        if (error) {
          this.logger.warn(
            `Storage remove failed for ${row.storagePath}: ${error.message}`,
          );
        }
      }
      await row.update({ status: UserExportStatus.EXPIRED, storagePath: null });
    }
  }
}
