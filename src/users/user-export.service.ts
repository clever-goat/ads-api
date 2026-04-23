import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/sequelize';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Op, QueryTypes, Sequelize } from 'sequelize';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { addDays } from 'date-fns';
import { UserExport, UserExportStatus } from './user-export.model';
import {
  QUEUE_USER_EXPORT,
  USER_EXPORTS_BUCKET,
  USER_EXPORT_RETENTION_DAYS,
  USER_EXPORT_SIGNED_URL_TTL_SECONDS,
} from './users.constants';

export interface UserExportJobData {
  exportId: string;
  userId: string;
}

/**
 * GDPR 20. cikk (adathordozhatóság). Exports are generated asynchronously —
 * similar to Facebook/Google: request → BullMQ job → Supabase Storage → in-app
 * notification. Files auto-expire after 30 days (see retention cron).
 */
@Injectable()
export class UserExportService {
  private readonly logger = new Logger(UserExportService.name);
  private readonly supabase: SupabaseClient | null = null;

  constructor(
    @InjectModel(UserExport)
    private readonly exportModel: typeof UserExport,
    @InjectConnection() private readonly sequelize: Sequelize,
    @InjectQueue(QUEUE_USER_EXPORT) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {
    const url = this.config.get<string>('SUPABASE_URL');
    const key = this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY');
    if (url && key) this.supabase = createClient(url, key);
  }

  // ── Request side (called from controller) ────────────────────────────

  async requestExport(userId: string): Promise<UserExport> {
    // Dedupe: one active (pending/processing/ready-not-expired) export per user.
    const active = await this.exportModel.findOne({
      where: {
        userId,
        status: {
          [Op.in]: [
            UserExportStatus.PENDING,
            UserExportStatus.PROCESSING,
            UserExportStatus.READY,
          ],
        },
      },
      order: [['requestedAt', 'DESC']],
    });
    if (active) {
      throw new BadRequestException(
        active.status === UserExportStatus.READY
          ? 'Már létezik érvényes export — törold előbb, ha újat szeretnél.'
          : 'Már van futó export kérés.',
      );
    }

    const row = await this.exportModel.create({ userId });
    await this.queue.add(
      'generate',
      { exportId: row.id, userId } satisfies UserExportJobData,
      { jobId: `export-${row.id}` },
    );
    return row;
  }

  async listMine(userId: string): Promise<UserExport[]> {
    return this.exportModel.findAll({
      where: { userId },
      order: [['requestedAt', 'DESC']],
      limit: 20,
    });
  }

  async getDownloadUrl(
    exportId: string,
    userId: string,
  ): Promise<{ url: string; expiresIn: number }> {
    const row = await this.exportModel.findByPk(exportId);
    if (!row || row.userId !== userId) throw new NotFoundException();
    if (row.status !== UserExportStatus.READY || !row.storagePath) {
      throw new BadRequestException('Export még nem érhető el.');
    }
    if (!this.supabase) {
      throw new InternalServerErrorException('Storage nincs konfigurálva.');
    }

    const { data, error } = await this.supabase.storage
      .from(USER_EXPORTS_BUCKET)
      .createSignedUrl(row.storagePath, USER_EXPORT_SIGNED_URL_TTL_SECONDS);
    if (error || !data?.signedUrl) {
      throw new InternalServerErrorException(
        `Failed to sign export URL: ${error?.message ?? 'unknown'}`,
      );
    }

    return { url: data.signedUrl, expiresIn: USER_EXPORT_SIGNED_URL_TTL_SECONDS };
  }

  async deleteExport(exportId: string, userId: string): Promise<void> {
    const row = await this.exportModel.findByPk(exportId);
    if (!row || row.userId !== userId) throw new NotFoundException();

    if (row.storagePath && this.supabase) {
      await this.supabase.storage
        .from(USER_EXPORTS_BUCKET)
        .remove([row.storagePath]);
    }
    await row.destroy();
  }

  // ── Worker side ──────────────────────────────────────────────────────

  /** Used by the worker — uploads the ZIP to Supabase Storage, marks row ready. */
  async completeExport(row: UserExport, zipBuffer: Buffer): Promise<void> {
    if (!this.supabase) {
      throw new InternalServerErrorException('Storage nincs konfigurálva.');
    }

    const storagePath = `${row.userId}/${row.id}.zip`;
    const { error } = await this.supabase.storage
      .from(USER_EXPORTS_BUCKET)
      .upload(storagePath, zipBuffer, {
        contentType: 'application/zip',
        upsert: true,
      });
    if (error) throw new Error(`Storage upload failed: ${error.message}`);

    const now = new Date();
    await row.update({
      status: UserExportStatus.READY,
      storagePath,
      fileSize: zipBuffer.length,
      completedAt: now,
      expiresAt: addDays(now, USER_EXPORT_RETENTION_DAYS),
    });
  }

  async markFailed(row: UserExport, error: string): Promise<void> {
    await row.update({ status: UserExportStatus.FAILED, error });
  }

  // ── Data gathering (shared between worker + any on-demand caller) ────

  async gatherUserData(
    userId: string,
    email: string | null,
  ): Promise<Record<string, unknown>> {
    const q = async (sql: string) =>
      this.sequelize
        .query(sql, {
          replacements: { userId },
          type: QueryTypes.SELECT,
        })
        .catch((err) => {
          this.logger.warn(`Export query failed: ${(err as Error).message}`);
          return [];
        });

    return {
      exportedAt: new Date().toISOString(),
      user: { id: userId, email },
      organizations: await q(
        `SELECT o.*, m.role, m.invited_at, m.joined_at,
                (o.owner_user_id = :userId) AS is_owner
         FROM organizations o
         JOIN organization_members m ON m.organization_id = o.id
         WHERE m.user_id = :userId`,
      ),
      groupMemberships: await q(
        `SELECT g.*, gm.role, gm.created_at AS joined_at
         FROM group_members gm
         JOIN groups g ON g.id = gm.group_id
         WHERE gm.user_id = :userId`,
      ),
      postsAuthored: await q(
        'SELECT * FROM posts WHERE created_by = :userId',
      ),
      postRevisionsAuthored: await q(
        'SELECT * FROM post_revisions WHERE editor_user_id = :userId',
      ),
      contentPlansAuthored: await q(
        'SELECT * FROM content_plans WHERE created_by = :userId',
      ),
      mediaAssetsAuthored: await q(
        'SELECT * FROM media_assets WHERE created_by = :userId',
      ),
      usageEvents: await q(
        'SELECT * FROM usage_events WHERE user_id = :userId',
      ),
      feedback: await q('SELECT * FROM feedback WHERE user_id = :userId'),
      notifications: await q(
        'SELECT * FROM notifications WHERE user_id = :userId',
      ),
      notificationPreferences: await q(
        'SELECT * FROM notification_preferences WHERE user_id = :userId',
      ),
      billingProfiles: await q(
        `SELECT bp.* FROM billing_profiles bp
         JOIN organizations o ON o.id = bp.organization_id
         WHERE o.owner_user_id = :userId`,
      ),
      invoices: await q(
        `SELECT i.* FROM invoices i
         JOIN organizations o ON o.id = i.organization_id
         WHERE o.owner_user_id = :userId`,
      ),
    };
  }
}
