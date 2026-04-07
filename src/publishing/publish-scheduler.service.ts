import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { Post, PostStatus } from '../posts/post.model';
import { PublishDispatcher } from './publish-dispatcher.service';

/**
 * Cron job that picks up due scheduled posts and dispatches them to publish queues.
 * Runs every 5 minutes. Does NOT do any heavy work — only adds jobs to Bull queues.
 */
@Injectable()
export class PublishScheduler {
  private readonly logger = new Logger(PublishScheduler.name);

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    private readonly dispatcher: PublishDispatcher,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleScheduledPosts() {
    const now = new Date();

    // Find all posts that are scheduled and due
    const duePosts = await this.postModel.findAll({
      where: {
        status: PostStatus.SCHEDULED,
        scheduledFor: { [Op.lte]: now },
      },
      limit: 100,
    });

    if (duePosts.length === 0) return;

    this.logger.log(`Found ${duePosts.length} due scheduled posts`);

    for (const post of duePosts) {
      // Mark as "processing" to avoid picking up again on next cron tick
      await post.update({ status: PostStatus.APPROVED });
      await this.dispatcher.dispatch(post.id, post.groupId, post.platform);
    }

    this.logger.log(`Dispatched ${duePosts.length} posts to publish queues`);
  }
}
