import { Logger } from '@nestjs/common';
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectModel } from '@nestjs/sequelize';
import {
  ContentPlan,
  SchedulingMode,
} from '../../content-plans/content-plan.model';
import { Group } from '../../groups/group.model';
import { CalendarPlannerService } from '../calendar-planner.service';
import { IntelligentSchedulerService } from '../intelligent-scheduler.service';
import { PlannedPostGeneratorService } from '../planned-post-generator.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationCategory } from '../../notifications/notification.model';
import { QUEUE_PLAN_CALENDAR } from '../publishing.constants';

export interface PlanCalendarJobData {
  contentPlanId: string;
  groupId: string;
  userId: string;
}

/**
 * Background worker that runs Calendar Intelligence for a content plan.
 * Creates planned posts with topic + angle, then sends a notification.
 */
@Processor(QUEUE_PLAN_CALENDAR, { concurrency: 3 })
export class PlanCalendarWorker extends WorkerHost {
  private readonly logger = new Logger(PlanCalendarWorker.name);

  constructor(
    @InjectModel(ContentPlan)
    private readonly contentPlanModel: typeof ContentPlan,
    @InjectModel(Group) private readonly groupModel: typeof Group,
    private readonly calendarPlanner: CalendarPlannerService,
    private readonly intelligentScheduler: IntelligentSchedulerService,
    private readonly plannedPostGenerator: PlannedPostGeneratorService,
    private readonly notifications: NotificationsService,
  ) {
    super();
  }

  async process(job: Job<PlanCalendarJobData>) {
    const { contentPlanId, groupId, userId } = job.data;

    this.logger.log(`Planning calendar for content plan ${contentPlanId}`);

    const plan = await this.contentPlanModel.findByPk(contentPlanId);
    if (!plan) throw new Error(`ContentPlan ${contentPlanId} not found`);

    const group = await this.groupModel.findByPk(groupId);
    const orgId = group?.organizationId ?? groupId;

    // Calculate target post count from cadence + date range
    const slotCount = this.plannedPostGenerator.countSlots(plan);
    let postCount = 0;

    if (plan.schedulingMode === SchedulingMode.INTELLIGENT) {
      // Calendar Intelligence: AI decides date+time+topic+angle together
      try {
        const intelligentPosts = await this.intelligentScheduler.plan(
          plan,
          slotCount,
        );
        this.logger.log(
          `IntelligentScheduler returned ${intelligentPosts.length}/${slotCount} posts for plan ${contentPlanId}`,
        );
        if (intelligentPosts.length > 0) {
          postCount =
            await this.plannedPostGenerator.generateFromIntelligentPlan(
              plan,
              intelligentPosts,
            );
        }
      } catch (error) {
        this.logger.warn(
          `IntelligentScheduler failed for plan ${contentPlanId}: ${(error as Error).message}`,
        );
      }
    } else {
      // Manual mode: algorithmic slots + AI topics+angles
      try {
        const topics = await this.calendarPlanner.plan(plan, slotCount);
        this.logger.log(
          `AI returned ${topics.length}/${slotCount} topics for plan ${contentPlanId}`,
        );
        if (topics.length > 0) {
          postCount = await this.plannedPostGenerator.generateWithTopics(
            plan,
            topics,
          );
        }
      } catch (error) {
        this.logger.warn(
          `Calendar Intelligence failed for plan ${contentPlanId}, using fallback: ${(error as Error).message}`,
        );
      }
    }

    // Fallback to algorithmic if AI produced nothing (works for both modes)
    if (postCount === 0) {
      this.logger.warn(
        `No AI output for plan ${contentPlanId}, falling back to algorithmic (posts will have no topic/angle)`,
      );
      postCount = await this.plannedPostGenerator.generateAlgorithmic(plan);
    }

    // Mark plan as active
    await plan.update({ status: 'active' });

    // Send notification
    await this.notifications.send({
      orgId,
      userId,
      groupId,
      category: NotificationCategory.CALENDAR_READY,
      titleKey: 'calendar_ready.title',
      titleVars: { name: plan.name, count: String(postCount) },
      bodyKey: 'calendar_ready.body',
      bodyVars: { name: plan.name, count: String(postCount) },
      metadata: { contentPlanId, postCount },
    });

    this.logger.log(
      `Calendar planned: ${postCount} posts for plan ${contentPlanId}`,
    );
    return { postCount };
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<PlanCalendarJobData>, error: Error) {
    this.logger.error(
      `Calendar planning failed for plan ${job.data.contentPlanId}: ${error.message}`,
    );
    // Don't leave plan stuck in 'generating'
    if (job.attemptsMade >= (job.opts.attempts ?? 3)) {
      await this.contentPlanModel.update(
        { status: 'active' },
        { where: { id: job.data.contentPlanId } },
      );
    }
  }
}
