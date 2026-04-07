import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Op } from 'sequelize';
import { ContentPlan, PublishMode, ContentPlanGoal } from './content-plan.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { Post, PostStatus } from '../posts/post.model';
import { CreateContentPlanDto } from './dto/create-content-plan.dto';
import { UpdateContentPlanDto } from './dto/update-content-plan.dto';
import { QUEUE_PLAN_CALENDAR } from '../publishing/publishing.constants';
import type { PlanCalendarJobData } from '../publishing/workers/plan-calendar-worker';

@Injectable()
export class ContentPlansService {
  private readonly logger = new Logger(ContentPlansService.name);

  constructor(
    @InjectModel(ContentPlan)
    private readonly model: typeof ContentPlan,
    @InjectModel(BrandIdentity)
    private readonly brandIdentityModel: typeof BrandIdentity,
    @InjectModel(Post)
    private readonly postModel: typeof Post,
    @InjectQueue(QUEUE_PLAN_CALENDAR)
    private readonly planCalendarQueue: Queue,
  ) {}

  async findAll(groupId: string) {
    return this.model.findAll({
      where: { groupId },
      order: [['internal', 'ASC'], ['createdAt', 'DESC']],
    });
  }

  async findOne(id: string, groupId: string) {
    const plan = await this.model.findOne({ where: { id, groupId } });
    if (!plan) throw new NotFoundException('Content Plan not found');
    return plan;
  }

  async create(groupId: string, dto: CreateContentPlanDto, userId: string) {
    const brandIdentity = await this.brandIdentityModel.findOne({
      where: { groupId, isDefault: true },
    });
    if (!brandIdentity) {
      throw new BadRequestException('Nincs Brand Identity a projektben. Töltsd ki az onboardingot először.');
    }

    if (!dto.platforms || dto.platforms.length === 0) {
      throw new BadRequestException('Legalább egy platformot válassz.');
    }

    const plan = await this.model.create({
      groupId,
      brandIdentityId: brandIdentity.id,
      name: dto.name,
      channelTargets: dto.platforms,
      publishMode: (dto.publishMode as PublishMode) ?? PublishMode.SEMI_AUTO,
      goal: (dto.goal as ContentPlanGoal) ?? ContentPlanGoal.GENERAL,
      cadence: dto.cadence ?? null,
      rules: dto.rules ?? null,
      startDate: dto.startDate ?? null,
      endDate: dto.endDate ?? null,
      internal: false,
      createdBy: userId,
    });

    // Queue calendar planning in background
    if (dto.cadence && dto.startDate) {
      await this.queueCalendarPlanning(plan, userId);
    }

    return plan;
  }

  async update(id: string, groupId: string, dto: UpdateContentPlanDto, userId?: string) {
    const plan = await this.findOne(id, groupId);

    if (plan.internal && dto.publishMode) {
      throw new BadRequestException('Az "Általános" plan módja nem módosítható.');
    }

    const updates: Record<string, unknown> = {};
    if (dto.name !== undefined) updates.name = dto.name;
    if (dto.platforms !== undefined) updates.channelTargets = dto.platforms;
    if (dto.publishMode !== undefined) updates.publishMode = dto.publishMode;
    if (dto.goal !== undefined) updates.goal = dto.goal;
    if (dto.status !== undefined) updates.status = dto.status;
    if (dto.cadence !== undefined) updates.cadence = dto.cadence;
    if (dto.rules !== undefined) updates.rules = dto.rules;
    if (dto.startDate !== undefined) updates.startDate = dto.startDate;
    if (dto.endDate !== undefined) updates.endDate = dto.endDate;

    await plan.update(updates);

    // Re-queue calendar planning if schedule-affecting fields changed
    const needsRegenerate = dto.cadence || dto.platforms || dto.rules
      || dto.startDate !== undefined || dto.endDate !== undefined;
    if (needsRegenerate && plan.cadence && plan.startDate) {
      await this.queueCalendarPlanning(plan, userId);
    }

    return plan;
  }

  /**
   * Get count of unpublished posts for a content plan (for delete confirmation).
   */
  async getDeleteInfo(id: string, groupId: string) {
    const plan = await this.findOne(id, groupId);
    const unpublishedCount = await this.postModel.count({
      where: {
        contentPlanId: id,
        status: { [Op.notIn]: [PostStatus.PUBLISHED, PostStatus.CANCELED, PostStatus.FAILED] },
      },
    });
    return { planName: plan.name, unpublishedCount };
  }

  async delete(id: string, groupId: string) {
    const plan = await this.findOne(id, groupId);
    if (plan.internal) {
      throw new BadRequestException('Az "Általános" plan nem törölhető.');
    }

    // Unpublished posts: delete
    await this.postModel.destroy({
      where: {
        contentPlanId: id,
        status: { [Op.notIn]: [PostStatus.PUBLISHED] },
      },
    });

    // Published posts: detach from plan (keep them, just nullify FK)
    await this.postModel.update(
      { contentPlanId: null as any },
      { where: { contentPlanId: id, status: PostStatus.PUBLISHED } },
    );

    await plan.destroy();
  }

  /**
   * Queue calendar planning as a background job.
   * Returns immediately — the worker handles AI planning + notification.
   */
  private async queueCalendarPlanning(plan: ContentPlan, userId?: string): Promise<void> {
    const jobData: PlanCalendarJobData = {
      contentPlanId: plan.id,
      groupId: plan.groupId,
      userId: userId ?? 'system',
    };

    await plan.update({ status: 'generating' });

    await this.planCalendarQueue.add('plan', jobData, {
      jobId: `plan-${plan.id}-${Date.now()}`,
    });

    this.logger.log(`Queued calendar planning for content plan ${plan.id}`);
  }
}
