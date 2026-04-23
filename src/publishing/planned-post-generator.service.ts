import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { addDays, format } from 'date-fns';
import { Post, PostStatus, PostSource } from '../posts/post.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import type { TopicPlan } from './calendar-planner.service';
import type { IntelligentPost } from './intelligent-scheduler.service';

interface PlannedSlot {
  scheduledFor: Date;
  platform: string;
}

/**
 * Generates concrete 'planned' posts for a content plan.
 *
 * Two modes:
 * - generateAlgorithmic: time slots from cadence, no topic/angle
 * - generateWithTopics: same time slots + AI-planned topic/angle pairs
 */
@Injectable()
export class PlannedPostGeneratorService {
  private readonly logger = new Logger(PlannedPostGeneratorService.name);

  constructor(@InjectModel(Post) private readonly postModel: typeof Post) {}

  /**
   * Generate planned posts with AI topics paired to algorithmic time slots.
   */
  async generateWithTopics(
    plan: ContentPlan,
    topics: TopicPlan[],
  ): Promise<number> {
    await this.deletePlannedPosts(plan.id);

    const slots = this.calculateSlots(plan);
    if (slots.length === 0) return 0;

    const postsToCreate = slots.map((slot, i) => {
      const topicPlan = topics[i % topics.length]; // cycle if fewer topics than slots
      return {
        groupId: plan.groupId,
        contentPlanId: plan.id,
        brandIdentityId: plan.brandIdentityId,
        source: PostSource.CONTENT_PLAN,
        status: PostStatus.PLANNED,
        platform: slot.platform,
        scheduledFor: slot.scheduledFor,
        topic: topicPlan?.topic ?? null,
        angle: topicPlan?.angle ?? null,
        createdBy: null,
      };
    });

    await this.postModel.bulkCreate(postsToCreate as any[]);
    this.logger.log(
      `Generated ${postsToCreate.length} AI-planned posts for plan ${plan.id}`,
    );
    return postsToCreate.length;
  }

  /**
   * Generate planned posts from an Intelligent Scheduling result —
   * date, time, platform, topic and angle all chosen by the AI.
   */
  async generateFromIntelligentPlan(
    plan: ContentPlan,
    intelligentPosts: IntelligentPost[],
  ): Promise<number> {
    await this.deletePlannedPosts(plan.id);

    if (intelligentPosts.length === 0) return 0;

    const postsToCreate = intelligentPosts.map((p) => ({
      groupId: plan.groupId,
      contentPlanId: plan.id,
      brandIdentityId: plan.brandIdentityId,
      source: PostSource.CONTENT_PLAN,
      status: PostStatus.PLANNED,
      platform: p.platform,
      scheduledFor: p.scheduledFor,
      topic: p.topic,
      angle: p.angle,
      reasoning: p.reasoning ?? null,
      createdBy: null,
    }));

    await this.postModel.bulkCreate(postsToCreate as any[]);
    this.logger.log(
      `Generated ${postsToCreate.length} intelligent-planned posts for plan ${plan.id}`,
    );
    return postsToCreate.length;
  }

  /**
   * Generate planned posts with algorithmic time slots only (no topic/angle).
   * Fallback when AI is unavailable.
   */
  async generateAlgorithmic(plan: ContentPlan): Promise<number> {
    await this.deletePlannedPosts(plan.id);

    const slots = this.calculateSlots(plan);
    if (slots.length === 0) return 0;

    const postsToCreate = slots.map((slot) => ({
      groupId: plan.groupId,
      contentPlanId: plan.id,
      brandIdentityId: plan.brandIdentityId,
      source: PostSource.CONTENT_PLAN,
      status: PostStatus.PLANNED,
      platform: slot.platform,
      scheduledFor: slot.scheduledFor,
      createdBy: null,
    }));

    await this.postModel.bulkCreate(postsToCreate as any[]);
    this.logger.log(
      `Generated ${postsToCreate.length} algorithmic planned posts for plan ${plan.id}`,
    );
    return postsToCreate.length;
  }

  /**
   * Count how many slots will be generated for this plan.
   */
  countSlots(plan: ContentPlan): number {
    return this.calculateSlots(plan).length;
  }

  /**
   * Calculate concrete time slots from cadence + date range.
   * Deterministic — same inputs always produce same slot pattern.
   */
  private calculateSlots(plan: ContentPlan): PlannedSlot[] {
    const cadence = plan.cadence;
    if (!cadence) return [];

    const postsPerDay = Number(cadence.postsPerDay ?? 0);
    if (postsPerDay <= 0) return [];

    const startDate = plan.startDate;
    if (!startDate) return [];

    const platforms = this.getPlatforms(plan);
    if (platforms.length === 0) return [];

    const activeDays =
      Array.isArray(cadence.activeDays) &&
      (cadence.activeDays as number[]).length > 0
        ? (cadence.activeDays as number[])
        : [0, 1, 2, 3, 4];

    const activeHours = cadence.activeHours as
      | { start: string; end: string }
      | undefined;
    const quietHours = cadence.quietHours as
      | { start: string; end: string }
      | undefined;
    const startMin = this.parseTime(activeHours?.start ?? '09:00');
    const endMin = this.parseTime(activeHours?.end ?? '17:00');
    const totalMinutes = endMin - startMin;
    if (totalMinutes <= 0) return [];

    // Pre-calculate time offsets for each slot within a day
    const dayTimeOffsets: string[] = [];
    for (let i = 0; i < postsPerDay; i++) {
      const segmentSize = totalMinutes / postsPerDay;
      const segmentMid = startMin + Math.floor((i + 0.5) * segmentSize);
      dayTimeOffsets.push(this.safeTime(segmentMid, quietHours));
    }

    // Generate slots for each date in range
    const start = new Date(startDate);
    const end = plan.endDate ? new Date(plan.endDate) : addDays(start, 90);
    const totalDays =
      Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
    const now = new Date();
    const activeDaySet = new Set(activeDays);

    const slots: PlannedSlot[] = [];

    for (let d = 0; d < totalDays; d++) {
      const checkDate = addDays(start, d);
      const dow = (checkDate.getDay() + 6) % 7; // 0=Mon
      if (!activeDaySet.has(dow)) continue;

      const dateStr = format(checkDate, 'yyyy-MM-dd');

      for (const time of dayTimeOffsets) {
        const [h, m] = time.split(':').map(Number);
        const scheduledFor = new Date(
          `${dateStr}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`,
        );
        if (scheduledFor <= now) continue;

        // For now: same content on all platforms (1 slot, first platform)
        slots.push({ scheduledFor, platform: platforms[0] });
      }
    }

    return slots;
  }

  private async deletePlannedPosts(contentPlanId: string): Promise<void> {
    await this.postModel.destroy({
      where: { contentPlanId, status: PostStatus.PLANNED },
    });
  }

  private getPlatforms(plan: ContentPlan): string[] {
    const targets = plan.channelTargets as unknown;
    if (Array.isArray(targets)) {
      return targets
        .map((t: any) => (typeof t === 'string' ? t : t?.platform))
        .filter(Boolean);
    }
    return [];
  }

  // ── Time helpers ──

  private safeTime(
    minutes: number,
    quietHours?: { start: string; end: string },
  ): string {
    if (!quietHours || !this.isInQuietHours(minutes, quietHours)) {
      return this.minutesToTime(minutes);
    }
    const quietEnd = this.parseTime(quietHours.end);
    return this.minutesToTime(quietEnd + 1);
  }

  private isInQuietHours(
    minutes: number,
    qh: { start: string; end: string },
  ): boolean {
    const qs = this.parseTime(qh.start);
    const qe = this.parseTime(qh.end);
    if (qs > qe) return minutes >= qs || minutes <= qe;
    return minutes >= qs && minutes <= qe;
  }

  private parseTime(time: string): number {
    const [h, m] = time.split(':').map(Number);
    return (h ?? 9) * 60 + (m ?? 0);
  }

  private minutesToTime(minutes: number): string {
    const rounded = Math.round(minutes / 5) * 5;
    const h = Math.floor(rounded / 60) % 24;
    const m = rounded % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}
