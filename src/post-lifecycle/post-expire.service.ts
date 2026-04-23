import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { Post, PostStatus } from '../posts/post.model';
import { PostRevision, ChangeType } from '../posts/post-revision.model';
import { AppLoggerService } from '../app-logger/app-logger.service';

/** Default TTL for posts sitting in `needs_review`. Configurable via env. */
const DEFAULT_EXPIRE_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Batch size for the chunked update to avoid long table locks. */
const CHUNK_SIZE = 500;

/**
 * Daily cron that cancels `needs_review` posts the user has ignored for
 * longer than the TTL. Prevents the queue from filling with dead drafts
 * on abandoned accounts (and keeps the calendar / dashboard honest).
 *
 * TTL is measured against `updatedAt` — if the user has been editing or
 * re-running the post, each touch resets the clock. We intentionally do
 * NOT use `createdAt` because that would cancel posts under active editing
 * if the user takes longer than the TTL to finalize.
 *
 * Each cancellation gets an `APPROVAL_EVENT` revision with
 * `cascade: 'auto_expired'` so support can explain exactly why a post
 * disappeared from the needs_review queue.
 */
@Injectable()
export class PostExpireService {
  private readonly logger = new Logger(PostExpireService.name);
  private readonly ttlMs: number;

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(PostRevision)
    private readonly revisionModel: typeof PostRevision,
    private readonly config: ConfigService,
    private readonly appLogger: AppLoggerService,
  ) {
    const days = this.config.get<number>(
      'POST_NEEDS_REVIEW_EXPIRE_DAYS',
      DEFAULT_EXPIRE_DAYS,
    );
    this.ttlMs = Number(days) * MS_PER_DAY;
  }

  /** 03:30 UTC daily — off-peak, staggered from retention (03:00) and token-refresh (04:15). */
  @Cron('30 3 * * *', { name: 'post-needs-review-expire', timeZone: 'UTC' })
  async handleExpire(): Promise<void> {
    // Lifecycle module is loaded in both API and Worker processes (via
    // PostsModule re-exports). Run only in the worker to avoid double-cancel
    // races when two processes pick the same row.
    if (process.env.APP_ROLE !== 'worker') return;

    const cutoff = new Date(Date.now() - this.ttlMs);
    let totalCanceled = 0;

    // Chunked loop: pick up to CHUNK_SIZE stale posts, flip them one batch at
    // a time, write revisions for each. A large needs_review backlog could
    // otherwise lock the table for a long single UPDATE.
    //
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const stale = await this.postModel.findAll({
        where: {
          status: PostStatus.NEEDS_REVIEW,
          updatedAt: { [Op.lt]: cutoff },
        },
        attributes: ['id', 'status'],
        limit: CHUNK_SIZE,
      });

      if (stale.length === 0) break;

      const ids = stale.map((p) => p.id);

      // Conditional update: only flip rows that are still in needs_review.
      // Between the find and the update, a user could have approved one of
      // these posts — the WHERE clause drops any row whose status changed.
      const [affected] = await this.postModel.update(
        { status: PostStatus.CANCELED },
        {
          where: {
            id: { [Op.in]: ids },
            status: PostStatus.NEEDS_REVIEW,
          },
        },
      );

      if (affected === 0) {
        // Edge case: every candidate in this batch was touched between the
        // find and the update. Nothing to do; the next iteration will pick
        // up whatever is still stale.
        break;
      }

      // Record audit revisions for the rows we actually flipped. We re-select
      // to confirm which ones transitioned — `affected` is a count, not ids.
      const flipped = await this.postModel.findAll({
        where: {
          id: { [Op.in]: ids },
          status: PostStatus.CANCELED,
        },
        attributes: ['id'],
      });

      if (flipped.length > 0) {
        await this.revisionModel.bulkCreate(
          flipped.map((p) => ({
            postId: p.id,
            changeType: ChangeType.APPROVAL_EVENT,
            snapshot: { status: PostStatus.CANCELED },
            diff: { cascade: 'auto_expired', reason: 'needs_review_ttl' },
            editorUserId: null,
          })),
        );
      }

      totalCanceled += affected;

      // Fewer rows flipped than picked means this was the last batch.
      if (stale.length < CHUNK_SIZE) break;
    }

    if (totalCanceled > 0) {
      this.logger.log(
        `Auto-expired ${totalCanceled} needs_review post(s) older than ${this.ttlMs / MS_PER_DAY}d`,
      );
    } else {
      this.logger.debug(
        `No needs_review posts older than ${this.ttlMs / MS_PER_DAY}d`,
      );
    }

    void this.appLogger.log({
      module: 'post-lifecycle',
      action: 'expire_done',
      data: { canceled: totalCanceled, ttlDays: this.ttlMs / MS_PER_DAY },
    });
  }
}
