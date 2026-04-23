import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { subMonths } from 'date-fns';
import { UsageEvent } from '../usage/usage-event.model';
import { PostRevision } from '../posts/post-revision.model';
import { AppLoggerService } from '../app-logger/app-logger.service';

/** Retention periods — keep in sync with /docs/manual/gdpr.md. */
const USAGE_EVENT_RETENTION_MONTHS = 24;
const POST_REVISION_RETENTION_MONTHS = 12;
const CHUNK_SIZE = 1000;

/**
 * GDPR adatminimalizálás: régi audit / history rekordok törlése.
 * Runs nightly at 03:00 UTC. Chunked delete to avoid long table locks.
 */
@Injectable()
export class RetentionCleanupService {
  private readonly logger = new Logger(RetentionCleanupService.name);

  constructor(
    @InjectModel(UsageEvent) private readonly usageEventModel: typeof UsageEvent,
    @InjectModel(PostRevision)
    private readonly postRevisionModel: typeof PostRevision,
    private readonly appLogger: AppLoggerService,
  ) {}

  @Cron('0 3 * * *', { name: 'retention-cleanup', timeZone: 'UTC' })
  async runCleanup(): Promise<void> {
    this.logger.log('Starting retention cleanup');

    const usageDeleted = await this.chunkedDelete(
      this.usageEventModel,
      subMonths(new Date(), USAGE_EVENT_RETENTION_MONTHS),
      'createdAt',
    );
    const revisionDeleted = await this.chunkedDelete(
      this.postRevisionModel,
      subMonths(new Date(), POST_REVISION_RETENTION_MONTHS),
      'createdAt',
    );

    this.logger.log(
      `Retention cleanup finished: usage_events=${usageDeleted}, post_revisions=${revisionDeleted}`,
    );

    void this.appLogger.log({
      module: 'retention',
      action: 'cleanup_done',
      data: { usageDeleted, revisionDeleted },
    });
  }

  private async chunkedDelete<M extends { destroy: Function }>(
    model: M,
    cutoff: Date,
    column: string,
  ): Promise<number> {
    let total = 0;
    // Loop until a pass deletes fewer than CHUNK_SIZE rows.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const affected = await (model as any).destroy({
        where: { [column]: { [Op.lt]: cutoff } },
        limit: CHUNK_SIZE,
      });
      total += affected;
      if (affected < CHUNK_SIZE) break;
    }
    return total;
  }
}
