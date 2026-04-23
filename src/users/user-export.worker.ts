import { Logger } from '@nestjs/common';
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/sequelize';
import { InjectConnection } from '@nestjs/sequelize';
import { Sequelize, QueryTypes } from 'sequelize';
import { createClient } from '@supabase/supabase-js';
import { PassThrough } from 'stream';
import archiver from 'archiver';
import { UserExport, UserExportStatus } from './user-export.model';
import { Organization } from '../organizations/organization.model';
import { UserExportService, UserExportJobData } from './user-export.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationCategory } from '../notifications/notification.model';
import {
  QUEUE_USER_EXPORT,
  USER_EXPORT_MAX_FILE_BYTES,
  USER_EXPORT_MAX_TOTAL_BYTES,
} from './users.constants';

interface MediaRow {
  id: string;
  url: string;
  mime_type: string;
  size_bytes: number | null;
  filename: string | null;
}

interface MediaTruncation {
  included: number;
  skipped: number;
  skippedIds: string[];
  reason: 'size_limit' | 'fetch_failed' | 'mixed' | null;
}

@Processor(QUEUE_USER_EXPORT, { concurrency: 2 })
export class UserExportWorker extends WorkerHost {
  private readonly logger = new Logger(UserExportWorker.name);

  constructor(
    @InjectModel(UserExport)
    private readonly exportModel: typeof UserExport,
    @InjectModel(Organization)
    private readonly orgModel: typeof Organization,
    @InjectConnection() private readonly sequelize: Sequelize,
    private readonly exportService: UserExportService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {
    super();
  }

  async process(job: Job<UserExportJobData>) {
    const { exportId, userId } = job.data;
    const row = await this.exportModel.findByPk(exportId);
    if (!row) {
      this.logger.warn(`Export ${exportId} not found — skipping`);
      return { skipped: true };
    }
    await row.update({ status: UserExportStatus.PROCESSING });

    const email = await this.lookupEmail(userId);
    const bundle = await this.exportService.gatherUserData(userId, email);

    const mediaRows = await this.loadUserMedia(userId);
    const { zipBuffer, truncation } = await this.buildZip(bundle, mediaRows);

    await this.exportService.completeExport(row, zipBuffer);
    await this.attachTruncationInfo(row, truncation);

    // Best-effort notification — needs an orgId, so use an owned org.
    const ownedOrg = await this.orgModel.findOne({
      where: { ownerUserId: userId },
      attributes: ['id'],
    });
    if (ownedOrg) {
      this.notifications
        .send({
          orgId: ownedOrg.id,
          userId,
          category: NotificationCategory.EXPORT_READY,
          titleKey: 'export_ready.title',
          bodyKey: 'export_ready.body',
        })
        .catch((err: Error) =>
          this.logger.warn(`export_ready notification failed: ${err.message}`),
        );
    }

    return { exportId, size: zipBuffer.length, media: truncation };
  }

  // ── ZIP assembly ─────────────────────────────────────────────────────

  private async buildZip(
    bundle: Record<string, unknown>,
    media: MediaRow[],
  ): Promise<{ zipBuffer: Buffer; truncation: MediaTruncation }> {
    const truncation: MediaTruncation = {
      included: 0,
      skipped: 0,
      skippedIds: [],
      reason: null,
    };

    // Pre-filter: drop oversized files before we even touch the network.
    const candidates: MediaRow[] = [];
    for (const m of media) {
      if ((m.size_bytes ?? 0) > USER_EXPORT_MAX_FILE_BYTES) {
        truncation.skipped++;
        truncation.skippedIds.push(m.id);
        truncation.reason = 'size_limit';
      } else {
        candidates.push(m);
      }
    }

    // Archiver streams into a PassThrough; we collect chunks into a Buffer.
    // 50 MB/file × 500 MB total means up to ~500 MB in RAM per export. That's
    // acceptable for MVP — concurrency is 2 so worst case ~1 GB peak.
    const passthrough = new PassThrough();
    const chunks: Buffer[] = [];
    const collected = new Promise<Buffer>((resolve, reject) => {
      passthrough.on('data', (c: Buffer) => chunks.push(c));
      passthrough.on('end', () => resolve(Buffer.concat(chunks)));
      passthrough.on('error', reject);
    });

    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', (err) => passthrough.destroy(err));
    archive.pipe(passthrough);

    let totalBinaryBytes = 0;

    for (const m of candidates) {
      try {
        const buf = await this.fetchBinary(m.url);

        if (buf.length > USER_EXPORT_MAX_FILE_BYTES) {
          truncation.skipped++;
          truncation.skippedIds.push(m.id);
          truncation.reason =
            truncation.reason === null ? 'size_limit' : 'mixed';
          continue;
        }
        if (totalBinaryBytes + buf.length > USER_EXPORT_MAX_TOTAL_BYTES) {
          truncation.skipped++;
          truncation.skippedIds.push(m.id);
          truncation.reason =
            truncation.reason === null ? 'size_limit' : 'mixed';
          continue;
        }

        archive.append(buf, { name: `media/${m.id}${this.extFor(m.mime_type)}` });
        totalBinaryBytes += buf.length;
        truncation.included++;
      } catch (err) {
        this.logger.warn(
          `Failed to fetch media ${m.id}: ${(err as Error).message}`,
        );
        truncation.skipped++;
        truncation.skippedIds.push(m.id);
        truncation.reason =
          truncation.reason === null ? 'fetch_failed' : 'mixed';
      }
    }

    // Stitch truncation info back into the JSON so the user knows what was
    // dropped and why.
    const finalBundle = { ...bundle, mediaTruncated: truncation };
    archive.append(JSON.stringify(finalBundle, null, 2), { name: 'data.json' });

    await archive.finalize();
    const zipBuffer = await collected;
    return { zipBuffer, truncation };
  }

  private async loadUserMedia(userId: string): Promise<MediaRow[]> {
    return this.sequelize.query<MediaRow>(
      `SELECT id, url, mime_type, size_bytes, filename
       FROM media_assets
       WHERE created_by = :userId`,
      { replacements: { userId }, type: QueryTypes.SELECT },
    );
  }

  private async fetchBinary(url: string): Promise<Buffer> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  private extFor(mime: string): string {
    const map: Record<string, string> = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'video/mp4': '.mp4',
    };
    return map[mime] ?? '';
  }

  private async attachTruncationInfo(
    row: UserExport,
    truncation: MediaTruncation,
  ): Promise<void> {
    if (truncation.skipped === 0) return;
    const prior = row.error ? `${row.error}\n` : '';
    await row.update({
      error: `${prior}${truncation.skipped} media file(s) skipped (${truncation.reason ?? 'unknown'})`,
    });
  }

  // ── Supabase admin email lookup ──────────────────────────────────────

  private async lookupEmail(userId: string): Promise<string | null> {
    const url = this.config.get<string>('SUPABASE_URL');
    const key = this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !key) return null;
    try {
      const supabase = createClient(url, key);
      const { data } = await supabase.auth.admin.getUserById(userId);
      return data.user?.email ?? null;
    } catch {
      return null;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<UserExportJobData>, error: Error) {
    this.logger.error(
      `Export ${job.data.exportId} failed (attempt ${job.attemptsMade}): ${error.message}`,
    );
    const row = await this.exportModel.findByPk(job.data.exportId);
    if (row) await this.exportService.markFailed(row, error.message);
  }
}
