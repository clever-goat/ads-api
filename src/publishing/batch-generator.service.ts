import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/sequelize';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Op } from 'sequelize';
import { addHours } from 'date-fns';
import { Post, PostStatus } from '../posts/post.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { QUEUE_GENERATE_POST } from './publishing.constants';
import type { GenerateJobData } from './generate-job.interface';

/** How many hours before the slot time should we generate the post? */
const DEFAULT_GENERATE_AHEAD_HOURS = 48;

/**
 * Cron job that runs every 5 minutes.
 * Picks up 'planned' posts whose scheduledFor is within the next 48h
 * and queues AI generation jobs for them.
 *
 * The planned posts are created by PlannedPostGeneratorService when
 * a content plan is saved.
 */
@Injectable()
export class BatchGeneratorService {
  private readonly logger = new Logger(BatchGeneratorService.name);

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(ContentPlan)
    private readonly contentPlanModel: typeof ContentPlan,
    @InjectQueue(QUEUE_GENERATE_POST) private readonly generateQueue: Queue,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleDuePosts() {
    const now = new Date();
    const horizon = addHours(now, DEFAULT_GENERATE_AHEAD_HOURS);

    // Find all planned posts whose scheduledFor is between now and now+48h
    const duePosts = await this.postModel.findAll({
      where: {
        status: PostStatus.PLANNED,
        scheduledFor: {
          [Op.gt]: now,
          [Op.lte]: horizon,
        },
      },
    });

    if (duePosts.length === 0) return;

    this.logger.log(
      `Found ${duePosts.length} planned posts due for generation within ${DEFAULT_GENERATE_AHEAD_HOURS}h`,
    );

    // Resolve `userId` from each post's content plan (`createdBy`). The worker
    // writes UUID columns (`post_revisions.editor_user_id`, `usage_events.user_id`)
    // so a literal sentinel like 'system' would fail the cast. Attribution-wise
    // the campaign creator is the right owner: their usage cap is what the
    // generation should count against.
    //
    // Per-plan cache keeps this O(distinct plans) instead of O(posts). We
    // fetch the status too so we can skip paused / archived campaigns — their
    // planned posts stay put and resume generating once the campaign goes
    // back to `active`.
    const planCache = new Map<
      string,
      { createdBy: string | null; status: string } | null
    >();
    const resolvePlan = async (contentPlanId: string) => {
      if (planCache.has(contentPlanId)) return planCache.get(contentPlanId)!;
      const plan = await this.contentPlanModel.findByPk(contentPlanId, {
        attributes: ['id', 'createdBy', 'status'],
      });
      const entry = plan
        ? { createdBy: plan.createdBy ?? null, status: plan.status }
        : null;
      planCache.set(contentPlanId, entry);
      return entry;
    };

    let jobCount = 0;
    let skippedNoCreator = 0;
    let skippedPausedArchived = 0;

    for (const post of duePosts) {
      const plan = await resolvePlan(post.contentPlanId!);
      if (plan && (plan.status === 'paused' || plan.status === 'archived')) {
        skippedPausedArchived++;
        continue;
      }
      const userId = plan?.createdBy ?? null;
      if (!userId) {
        // Without a real user we can't safely insert into UUID-typed audit
        // columns OR attribute usage. Skip and warn — the planned post stays
        // in 'planned' status and will be retried by the next cron tick (in
        // case the createdBy gets backfilled).
        this.logger.warn(
          `Skipping planned post ${post.id}: content plan ${post.contentPlanId} has no createdBy`,
        );
        skippedNoCreator++;
        continue;
      }

      const jobData: GenerateJobData = {
        postId: post.id,
        groupId: post.groupId,
        contentPlanId: post.contentPlanId!,
        brandIdentityId: post.brandIdentityId,
        platform: post.platform,
        scheduledFor: post.scheduledFor!.toISOString(),
        userId,
      };

      await this.generateQueue.add('generate', jobData, {
        jobId: `gen-${post.id}`,
      });

      jobCount++;
    }

    if (jobCount > 0) {
      this.logger.log(`Queued ${jobCount} generate jobs`);
    }
    if (skippedPausedArchived > 0) {
      this.logger.log(
        `Skipped ${skippedPausedArchived} post(s) in paused/archived campaigns`,
      );
    }
    if (skippedNoCreator > 0) {
      this.logger.warn(
        `${skippedNoCreator} planned post(s) skipped — missing content plan createdBy`,
      );
    }
  }
}
