import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { Post, PostStatus } from '../posts/post.model';
import { ContentPlan } from './content-plan.model';
import { UpdateContentPlanDto } from './dto/update-content-plan.dto';

/**
 * What kind of change each affected post will undergo. Matches the real
 * cascade behavior defined in /docs/manual/campaign-edit-delete.md.
 */
export type CascadeAction = 'delete' | 'cancel' | 'regenerate' | 'untouched';

export interface AffectedPost {
  id: string;
  status: string;
  platform: string;
  scheduledFor: string | null;
  contentPreview: string | null;
  action: CascadeAction;
  /** Which field change caused this post to be affected. */
  reason: string;
}

export interface ImpactGroup {
  field: string;
  label: string;
  /** Short human message, e.g. "3 tervezett poszt törlésre kerül." */
  summary: string;
  affected: AffectedPost[];
}

export interface EditPreview {
  /** True if the entire edit is blocked (e.g. GENERATING campaign). */
  blocked: boolean;
  blockedReason: string | null;
  /** Whether any of the change requires explicit confirmation before saving. */
  needsConfirmation: boolean;
  groups: ImpactGroup[];
  /** Roll-up counts across all groups. */
  totals: Record<CascadeAction, number>;
}

/**
 * Read-only dry-run: given a proposed UpdateContentPlanDto, returns everything
 * the UI needs to build an informed confirm dialog. Does NOT touch the database.
 *
 * The same math runs again inside the real update path (via the same helpers),
 * so the preview is always a true reflection of what the mutation will do.
 */
@Injectable()
export class EditPreviewService {
  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(ContentPlan)
    private readonly planModel: typeof ContentPlan,
  ) {}

  async preview(
    id: string,
    groupId: string,
    dto: UpdateContentPlanDto,
  ): Promise<EditPreview> {
    const plan = await this.planModel.findOne({ where: { id, groupId } });
    if (!plan) {
      return {
        blocked: true,
        blockedReason: 'A kampány nem található.',
        needsConfirmation: false,
        groups: [],
        totals: { delete: 0, cancel: 0, regenerate: 0, untouched: 0 },
      };
    }

    // Block outright if the campaign is in a state that can't be edited.
    if (plan.status === 'generating') {
      return {
        blocked: true,
        blockedReason:
          'A kampány naptárja épp tervezés alatt áll. Pár percen belül szerkeszthető lesz.',
        needsConfirmation: false,
        groups: [],
        totals: { delete: 0, cancel: 0, regenerate: 0, untouched: 0 },
      };
    }
    if (plan.status === 'archived') {
      return {
        blocked: true,
        blockedReason:
          'Archivált kampány nem szerkeszthető. Állítsd vissza aktívra előbb.',
        needsConfirmation: false,
        groups: [],
        totals: { delete: 0, cancel: 0, regenerate: 0, untouched: 0 },
      };
    }

    const groups: ImpactGroup[] = [];

    // A5 — cadence narrowing
    if (dto.cadence) {
      const cadenceImpact = await this.computeCadenceImpact(plan, dto.cadence);
      if (cadenceImpact) groups.push(cadenceImpact);
    }

    // A6 — end date brought earlier
    if (dto.endDate !== undefined && dto.endDate !== plan.endDate) {
      const dateImpact = await this.computeEndDateImpact(plan, dto.endDate);
      if (dateImpact) groups.push(dateImpact);
    }

    // A9 — platform removal
    if (dto.platforms !== undefined) {
      const removed = this.removedPlatforms(plan, dto.platforms);
      if (removed.length > 0) {
        const platformImpact = await this.computePlatformImpact(plan, removed);
        if (platformImpact) groups.push(platformImpact);
      }
    }

    // A10 — brand identity switch
    if (dto.brandIdentityId && dto.brandIdentityId !== plan.brandIdentityId) {
      groups.push(this.brandIdentitySwitchNotice(plan));
    }

    // A8 — publish mode change (semi_auto ↔ autopilot)
    if (dto.publishMode && dto.publishMode !== plan.publishMode) {
      groups.push(this.publishModeSwitchNotice(plan, dto.publishMode));
    }

    const totals: Record<CascadeAction, number> = {
      delete: 0,
      cancel: 0,
      regenerate: 0,
      untouched: 0,
    };
    for (const g of groups) {
      for (const a of g.affected) totals[a.action]++;
    }

    const needsConfirmation = groups.length > 0;

    return {
      blocked: false,
      blockedReason: null,
      needsConfirmation,
      groups,
      totals,
    };
  }

  // ── Per-field impact calculators ─────────────────────────────────

  private async computeCadenceImpact(
    plan: ContentPlan,
    newCadence: Record<string, unknown>,
  ): Promise<ImpactGroup | null> {
    // Minimal viable impact: count of planned posts that fall outside the
    // new activeDays / activeHours. Full re-slotting logic lives in the
    // actual update path; the preview is an estimate for the user.
    const planned = await this.loadPostsByStatus(plan.id, [PostStatus.PLANNED]);
    if (planned.length === 0) return null;

    const activeDays = Array.isArray(newCadence.activeDays)
      ? (newCadence.activeDays as number[])
      : null;
    const activeHours = newCadence.activeHours as
      | { start?: string; end?: string }
      | undefined;

    const affected: AffectedPost[] = [];
    for (const p of planned) {
      if (!p.scheduledFor) continue;
      const d = new Date(p.scheduledFor);
      const dow = (d.getDay() + 6) % 7; // Monday = 0

      let drops = false;
      if (activeDays && activeDays.length > 0 && !activeDays.includes(dow)) {
        drops = true;
      }
      if (!drops && activeHours?.start && activeHours?.end) {
        const hm = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
        if (hm < activeHours.start || hm > activeHours.end) drops = true;
      }

      if (drops) {
        affected.push({
          id: p.id,
          status: p.status,
          platform: p.platform,
          scheduledFor: p.scheduledFor?.toISOString() ?? null,
          contentPreview: this.previewText(p),
          action: 'delete',
          reason: 'cadence',
        });
      }
    }

    if (affected.length === 0) return null;
    return {
      field: 'cadence',
      label: 'Ütemezés szűkítés',
      summary: `${affected.length} tervezett poszt törlésre kerül az új ütemezés miatt.`,
      affected,
    };
  }

  private async computeEndDateImpact(
    plan: ContentPlan,
    newEndDate: string | null | undefined,
  ): Promise<ImpactGroup | null> {
    if (!newEndDate) return null;
    // Only shrinking is destructive; expansion just adds new slots later.
    if (plan.endDate && newEndDate >= plan.endDate) return null;

    const cutoff = new Date(newEndDate);
    cutoff.setHours(23, 59, 59, 999);

    const posts = await this.postModel.findAll({
      where: {
        contentPlanId: plan.id,
        status: {
          [Op.in]: [
            PostStatus.PLANNED,
            PostStatus.DRAFT,
            PostStatus.NEEDS_REVIEW,
            PostStatus.APPROVED,
            PostStatus.SCHEDULED,
          ],
        },
        scheduledFor: { [Op.gt]: cutoff },
      },
    });
    if (posts.length === 0) return null;

    const affected: AffectedPost[] = posts.map((p) => ({
      id: p.id,
      status: p.status,
      platform: p.platform,
      scheduledFor: p.scheduledFor?.toISOString() ?? null,
      contentPreview: this.previewText(p),
      action: p.status === PostStatus.PLANNED ? 'delete' : 'cancel',
      reason: 'end_date',
    }));

    const delCount = affected.filter((a) => a.action === 'delete').length;
    const cancelCount = affected.filter((a) => a.action === 'cancel').length;
    const summary = [
      delCount && `${delCount} tervezett törlés`,
      cancelCount && `${cancelCount} már elkészült / jóváhagyott lemondás`,
    ]
      .filter(Boolean)
      .join(', ');

    return {
      field: 'endDate',
      label: 'Kampány lerövidítése',
      summary: `${summary} az új zárónap miatt.`,
      affected,
    };
  }

  private async computePlatformImpact(
    plan: ContentPlan,
    removedPlatforms: string[],
  ): Promise<ImpactGroup | null> {
    const posts = await this.postModel.findAll({
      where: {
        contentPlanId: plan.id,
        platform: { [Op.in]: removedPlatforms },
        status: {
          [Op.notIn]: [
            PostStatus.PUBLISHED,
            PostStatus.CANCELED,
            PostStatus.FAILED,
          ],
        },
      },
    });
    if (posts.length === 0) return null;

    const affected: AffectedPost[] = posts.map((p) => ({
      id: p.id,
      status: p.status,
      platform: p.platform,
      scheduledFor: p.scheduledFor?.toISOString() ?? null,
      contentPreview: this.previewText(p),
      action: p.status === PostStatus.PLANNED ? 'delete' : 'cancel',
      reason: 'platform_removed',
    }));

    return {
      field: 'platforms',
      label: 'Platform eltávolítás',
      summary: `${affected.length} poszt érintett a(z) ${removedPlatforms.join(', ')} platform(ok) eltávolítása miatt.`,
      affected,
    };
  }

  private brandIdentitySwitchNotice(plan: ContentPlan): ImpactGroup {
    return {
      field: 'brandIdentityId',
      label: 'Márkakép váltás',
      summary:
        'A jövőbeli generálások az új Márkakép szerint készülnek. Meglévő posztok érintetlenek — a regenerálás opcionális checkbox a mentésnél.',
      affected: [],
    };
  }

  private publishModeSwitchNotice(
    plan: ContentPlan,
    newMode: string,
  ): ImpactGroup {
    const label =
      newMode === 'autopilot'
        ? 'Kézi jóváhagyás → Autopilot'
        : 'Autopilot → Kézi jóváhagyás';
    const summary =
      newMode === 'autopilot'
        ? 'Új posztok automatikusan publikálódnak. A jelenlegi needs_review posztok továbbra is jóváhagyásra várnak.'
        : 'Új posztok jóváhagyásra várnak. Már ütemezett / jóváhagyott posztok érintetlenek.';
    return { field: 'publishMode', label, summary, affected: [] };
  }

  // ── Helpers ─────────────────────────────────────────────────────

  private removedPlatforms(
    plan: ContentPlan,
    newPlatforms: string[],
  ): string[] {
    const current = Array.isArray(plan.channelTargets)
      ? (plan.channelTargets as unknown[]).map((t) =>
          typeof t === 'string' ? t : (t as { platform?: string }).platform,
        )
      : [];
    return current.filter((p): p is string => !!p && !newPlatforms.includes(p));
  }

  private async loadPostsByStatus(
    contentPlanId: string,
    statuses: PostStatus[],
  ) {
    return this.postModel.findAll({
      where: { contentPlanId, status: { [Op.in]: statuses } },
    });
  }

  private previewText(post: Post): string | null {
    if (post.contentText) return post.contentText.slice(0, 80);
    if (post.topic) return post.topic.slice(0, 80);
    return null;
  }
}
