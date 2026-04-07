import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/sequelize';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Op } from 'sequelize';
import { addHours } from 'date-fns';
import { Post, PostStatus } from '../posts/post.model';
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

    this.logger.log(`Found ${duePosts.length} planned posts due for generation within ${DEFAULT_GENERATE_AHEAD_HOURS}h`);

    let jobCount = 0;

    for (const post of duePosts) {
      const jobData: GenerateJobData = {
        postId: post.id,
        groupId: post.groupId,
        contentPlanId: post.contentPlanId!,
        brandIdentityId: post.brandIdentityId,
        platform: post.platform,
        scheduledFor: post.scheduledFor!.toISOString(),
        userId: 'system',
      };

      await this.generateQueue.add('generate', jobData, {
        jobId: `gen-${post.id}`,
      });

      jobCount++;
    }

    if (jobCount > 0) {
      this.logger.log(`Queued ${jobCount} generate jobs`);
    }
  }
}
