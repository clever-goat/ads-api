import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Op } from 'sequelize';
import {
  ContentPlan,
  ContentPlanStatus,
  PublishMode,
  ContentPlanGoal,
  SchedulingMode,
  ImageMode,
} from './content-plan.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { Post, PostStatus } from '../posts/post.model';
import { CreateContentPlanDto } from './dto/create-content-plan.dto';
import { UpdateContentPlanDto } from './dto/update-content-plan.dto';
import { QUEUE_PLAN_CALENDAR } from '../publishing/publishing.constants';
import type { PlanCalendarJobData } from '../publishing/workers/plan-calendar-worker';
import { BillingService } from '../billing/billing.service';
import { MediaFoldersService } from '../media-assets/media-folders.service';
import { EditPreviewService, type EditPreview } from './edit-preview.service';
import { PostCascadeService } from './post-cascade.service';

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
    private readonly billingService: BillingService,
    private readonly mediaFolders: MediaFoldersService,
    private readonly editPreview: EditPreviewService,
    private readonly cascade: PostCascadeService,
  ) {}

  /** Throws if the requested scheduling mode is not allowed for the group's tier. */
  private async assertSchedulingModeAllowed(
    groupId: string,
    mode: SchedulingMode | string | undefined,
  ): Promise<void> {
    if (mode !== SchedulingMode.INTELLIGENT) return;
    const tier = await this.billingService.getTier(groupId);
    if (!this.billingService.getLimits(tier).calendarIntelligence) {
      throw new BadRequestException(
        'Calendar Intelligence csak Pro és Agency csomagokban érhető el.',
      );
    }
  }

  /** Throws if the requested publish mode is not allowed for the group's tier. */
  private async assertPublishModeAllowed(
    groupId: string,
    mode: PublishMode | string | undefined,
  ): Promise<void> {
    if (mode !== PublishMode.AUTOPILOT) return;
    const tier = await this.billingService.getTier(groupId);
    if (!this.billingService.getLimits(tier).autopilot) {
      throw new BadRequestException(
        'Az Autopilot mód csak Pro és Agency csomagokban érhető el.',
      );
    }
  }

  async findAll(groupId: string) {
    return this.model.findAll({
      where: { groupId },
      order: [
        ['internal', 'ASC'],
        ['createdAt', 'DESC'],
      ],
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
      throw new BadRequestException(
        'Nincs Brand Identity a projektben. Töltsd ki az onboardingot először.',
      );
    }

    if (!dto.platforms || dto.platforms.length === 0) {
      throw new BadRequestException('Legalább egy platformot válassz.');
    }

    await this.assertSchedulingModeAllowed(groupId, dto.schedulingMode);
    await this.assertPublishModeAllowed(groupId, dto.publishMode);

    const imageMode = (dto.imageMode as ImageMode) ?? ImageMode.NONE;

    const plan = await this.model.create({
      groupId,
      brandIdentityId: brandIdentity.id,
      name: dto.name,
      channelTargets: dto.platforms,
      publishMode: (dto.publishMode as PublishMode) ?? PublishMode.SEMI_AUTO,
      goal: (dto.goal as ContentPlanGoal) ?? ContentPlanGoal.GENERAL,
      schedulingMode:
        (dto.schedulingMode as SchedulingMode) ?? SchedulingMode.MANUAL,
      cadence: dto.cadence ?? null,
      rules: dto.rules ?? null,
      imageMode,
      imageFolderIds: dto.imageFolderIds ?? null,
      startDate: dto.startDate ?? null,
      endDate: dto.endDate ?? null,
      internal: false,
      createdBy: userId,
    });

    // Auto-create a media folder for this campaign (for AI-generated images
    // or just as an organizational default). Idempotent.
    await this.mediaFolders.createForContentPlan(groupId, plan.id, dto.name);

    // Queue calendar planning in background
    if (dto.cadence && dto.startDate) {
      await this.queueCalendarPlanning(plan, userId);
    }

    return plan;
  }

  /**
   * True if `dto` only attempts to change `status` (and maybe
   * `confirmDestructiveChanges`/`regenerateExistingDrafts` flags, which are
   * flow-control and not real fields). Used to gate locked states — an
   * unarchive is allowed even while ARCHIVED, nothing else is.
   */
  private isOnlyStatusChange(dto: UpdateContentPlanDto): boolean {
    const controlFields = new Set([
      'status',
      'confirmDestructiveChanges',
      'regenerateExistingDrafts',
      'cancelScheduled',
    ]);
    const touched = Object.keys(dto).filter(
      (k) => (dto as Record<string, unknown>)[k] !== undefined,
    );
    if (touched.length === 0) return false;
    return touched.every((k) => controlFields.has(k));
  }

  async update(
    id: string,
    groupId: string,
    dto: UpdateContentPlanDto,
    userId?: string,
  ) {
    const plan = await this.findOne(id, groupId);

    // State guard per docs/manual/campaign-edit-delete.md.
    // GENERATING and ARCHIVED are locked for editing; the only allowed mutation
    // is a pure `status` change (which is how unarchive works).
    const onlyStatusChange = this.isOnlyStatusChange(dto);
    if (plan.status === ContentPlanStatus.GENERATING && !onlyStatusChange) {
      throw new HttpException(
        'A kampány naptárja épp tervezés alatt áll. Pár percen belül szerkeszthető lesz.',
        HttpStatus.LOCKED,
      );
    }
    if (plan.status === ContentPlanStatus.ARCHIVED && !onlyStatusChange) {
      throw new ConflictException(
        'Archivált kampány nem szerkeszthető. Állítsd vissza aktívra előbb.',
      );
    }

    if (plan.internal && dto.publishMode) {
      throw new BadRequestException(
        'Az "Általános" plan módja nem módosítható.',
      );
    }

    if (dto.schedulingMode !== undefined) {
      await this.assertSchedulingModeAllowed(groupId, dto.schedulingMode);
    }
    if (dto.publishMode !== undefined) {
      await this.assertPublishModeAllowed(groupId, dto.publishMode);
    }

    // Impact preview — same code the edit-preview endpoint uses. If the edit
    // would touch any existing post, require explicit opt-in.
    const preview = await this.editPreview.preview(id, groupId, dto);
    if (preview.needsConfirmation && !dto.confirmDestructiveChanges) {
      throw new HttpException(
        {
          message:
            'A módosítás meglévő posztokat érint. Erősítsd meg a confirmDestructiveChanges: true flaggel.',
          preview,
        },
        HttpStatus.PRECONDITION_FAILED,
      );
    }

    // Run the cascade now — delete / cancel affected posts before we mutate
    // the campaign itself. Done in the same transaction would be cleaner;
    // for MVP the sequence is acceptable.
    if (preview.needsConfirmation) {
      await this.applyPreviewCascade(preview, userId);
    }

    const updates: Record<string, unknown> = {};
    if (dto.name !== undefined) updates.name = dto.name;
    if (dto.platforms !== undefined) updates.channelTargets = dto.platforms;
    if (dto.publishMode !== undefined) updates.publishMode = dto.publishMode;
    if (dto.goal !== undefined) updates.goal = dto.goal;
    if (dto.schedulingMode !== undefined)
      updates.schedulingMode = dto.schedulingMode;
    if (dto.status !== undefined) updates.status = dto.status;
    if (dto.cadence !== undefined) updates.cadence = dto.cadence;
    if (dto.rules !== undefined) updates.rules = dto.rules;
    if (dto.imageMode !== undefined) updates.imageMode = dto.imageMode;
    if (dto.imageFolderIds !== undefined)
      updates.imageFolderIds = dto.imageFolderIds;
    if (dto.startDate !== undefined) updates.startDate = dto.startDate;
    if (dto.endDate !== undefined) updates.endDate = dto.endDate;
    if (dto.brandIdentityId !== undefined)
      updates.brandIdentityId = dto.brandIdentityId;

    await plan.update(updates);

    // Optional A2/A3/A10 behaviour: user asked us to reset existing drafts
    // and needs-review posts so the worker regenerates them with the new
    // rules / brand identity.
    if (dto.regenerateExistingDrafts) {
      await this.cascade.resetPostsToPlanned(
        plan.id,
        'user_requested_regenerate_via_update',
        userId ?? null,
      );
    }

    // B1 pause behaviour: when moving to `paused` with `cancelScheduled`,
    // stop every outgoing post for this campaign. Without the flag the
    // scheduled posts keep their schedule — they were already approved by
    // a human, pause only affects NEW generation.
    if (dto.status === ContentPlanStatus.PAUSED && dto.cancelScheduled) {
      const scheduled = await this.postModel.findAll({
        where: { contentPlanId: plan.id, status: PostStatus.SCHEDULED },
        attributes: ['id'],
      });
      if (scheduled.length > 0) {
        await this.cascade.cancelPostsByIds(
          scheduled.map((p) => p.id),
          'campaign_paused_with_cancel_scheduled',
          userId ?? null,
        );
      }
    }

    // Re-queue calendar planning if schedule-affecting fields changed
    const needsRegenerate =
      dto.cadence ||
      dto.platforms ||
      dto.rules ||
      dto.startDate !== undefined ||
      dto.endDate !== undefined;
    if (needsRegenerate && plan.cadence && plan.startDate) {
      await this.queueCalendarPlanning(plan, userId);
    }

    return plan;
  }

  /**
   * Execute the cascade described by an EditPreview: delete / cancel posts
   * according to the per-group `action` field. Grouped by action so we do one
   * bulk call each.
   */
  private async applyPreviewCascade(
    preview: EditPreview,
    userId?: string,
  ): Promise<void> {
    const toDelete: string[] = [];
    const toCancel: string[] = [];
    for (const group of preview.groups) {
      for (const post of group.affected) {
        if (post.action === 'delete') toDelete.push(post.id);
        else if (post.action === 'cancel') toCancel.push(post.id);
      }
    }
    if (toDelete.length) {
      await this.cascade.deletePostsByIds(toDelete, 'campaign_edit', userId ?? null);
    }
    if (toCancel.length) {
      await this.cascade.cancelPostsByIds(toCancel, 'campaign_edit', userId ?? null);
    }
  }

  /**
   * Get count of unpublished posts for a content plan (for delete confirmation).
   */
  async getDeleteInfo(id: string, groupId: string) {
    const plan = await this.findOne(id, groupId);
    const unpublishedCount = await this.postModel.count({
      where: {
        contentPlanId: id,
        status: {
          [Op.notIn]: [
            PostStatus.PUBLISHED,
            PostStatus.CANCELED,
            PostStatus.FAILED,
          ],
        },
      },
    });
    return { planName: plan.name, unpublishedCount };
  }

  /**
   * Hard-delete a campaign. Must be archived first — see B4 in
   * docs/manual/campaign-edit-delete.md.
   *
   * Cascade (summary, full rules in the doc):
   *   - `published` posts → `contentPlanId = NULL`, rows survive
   *   - `scheduled` / `approved` → `canceled` status
   *   - `draft` / `needs_review` / `planned` → hard delete
   *   - post revisions: cascade with deleted posts
   *   - media folder: configurable (move_to_root | delete)
   *   - usage events / metrics / notifications: untouched
   */
  async delete(
    id: string,
    groupId: string,
    options: { mediaAction?: 'move_to_root' | 'delete' } = {},
    userId?: string,
  ) {
    const plan = await this.findOne(id, groupId);
    if (plan.internal) {
      throw new BadRequestException('Az "Általános" plan nem törölhető.');
    }
    if (plan.status !== ContentPlanStatus.ARCHIVED) {
      throw new HttpException(
        'Csak archivált kampányt lehet véglegesen törölni. Archiváld előbb.',
        HttpStatus.PRECONDITION_FAILED,
      );
    }

    const mediaAction = options.mediaAction ?? 'move_to_root';
    const reason = 'campaign_deleted';

    // Partition posts by status so we can apply the right cascade action.
    const posts = await this.postModel.findAll({
      where: { contentPlanId: id },
      attributes: ['id', 'status'],
    });
    const published: string[] = [];
    const toCancel: string[] = [];
    const toDelete: string[] = [];
    for (const p of posts) {
      if (p.status === PostStatus.PUBLISHED) published.push(p.id);
      else if (
        p.status === PostStatus.SCHEDULED ||
        p.status === PostStatus.APPROVED ||
        p.status === PostStatus.NEEDS_REVIEW
      )
        toCancel.push(p.id);
      else toDelete.push(p.id);
    }

    if (toDelete.length) {
      await this.cascade.deletePostsByIds(toDelete, reason, userId ?? null);
    }
    if (toCancel.length) {
      await this.cascade.cancelPostsByIds(toCancel, reason, userId ?? null);
    }
    if (published.length) {
      await this.cascade.nullifyContentPlanId(
        published,
        reason,
        userId ?? null,
      );
    }

    // Media folder: auto-created per campaign (by createForContentPlan). If
    // it exists we either move its assets to root (default, preserves the
    // library) or delete them outright.
    await this.mediaFolders.deleteForContentPlan(
      groupId,
      id,
      mediaAction === 'delete',
    );

    await plan.destroy();

    return {
      deleted: true,
      postsDeleted: toDelete.length,
      postsCanceled: toCancel.length,
      postsKeptAnonymized: published.length,
    };
  }

  /**
   * Queue calendar planning as a background job.
   * Returns immediately — the worker handles AI planning + notification.
   */
  private async queueCalendarPlanning(
    plan: ContentPlan,
    userId?: string,
  ): Promise<void> {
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
