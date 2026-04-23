import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { UsageEvent, UsageEventType } from '../usage/usage-event.model';
import { Group } from '../groups/group.model';
import { Post, PostStatus } from '../posts/post.model';
import { Tier, TierLimits, TIER_LIMITS } from './billing.constants';
import { Subscription, SubscriptionStatus } from './subscription.model';
import { getPlatformCharLimits } from '../platform/platform.constants';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationCategory } from '../notifications/notification.model';

/** Grace period for past_due subscriptions before degrading to free (days). */
const PAST_DUE_GRACE_DAYS = 30;

/**
 * Start of the current UTC day. Used for the daily abuse cap so the limit
 * resets at a predictable wall-clock moment (midnight UTC) rather than a
 * rolling 24h window. This matches what we promise users in the marketing
 * docs ("napi rate limit, éjfélkor resetel UTC").
 */
function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

/** Start of the next UTC day — the next reset boundary. */
function nextUtcDayStart(now: Date = new Date()): Date {
  const d = startOfUtcDay(now);
  d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    @InjectModel(UsageEvent)
    private readonly usageEventModel: typeof UsageEvent,
    @InjectModel(Group)
    private readonly groupModel: typeof Group,
    @InjectModel(Post)
    private readonly postModel: typeof Post,
    @InjectModel(Subscription)
    private readonly subscriptionModel: typeof Subscription,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Get the current tier for a group.
   * Resolves the group's organization → most recent subscription, then applies
   * the resolution rules (active/trialing → tier; canceled-but-period-not-ended → tier;
   * past_due within grace → tier; everything else → free).
   *
   * See docs/manual/subscriptions.md for the full state matrix.
   */
  async getTier(groupId: string): Promise<Tier> {
    const group = await this.groupModel.findByPk(groupId);
    if (!group) return 'free';
    return this.getTierForOrganization(group.organizationId);
  }

  /**
   * Resolve the effective tier for an organization based on its most recent subscription.
   */
  async getTierForOrganization(organizationId: string): Promise<Tier> {
    const sub = await this.subscriptionModel.findOne({
      where: { organizationId },
      order: [['createdAt', 'DESC']],
    });
    return this.resolveTier(sub);
  }

  /**
   * Pure tier-from-subscription logic. Exposed for tests and reuse.
   */
  resolveTier(sub: Subscription | null): Tier {
    if (!sub) return 'free';

    const now = new Date();

    // Active or trialing — fully entitled
    if (sub.status === SubscriptionStatus.ACTIVE || sub.status === SubscriptionStatus.TRIALING) {
      return sub.tier;
    }

    // Canceled but the paid-for period hasn't ended yet — keep access
    if (
      sub.status === SubscriptionStatus.CANCELED &&
      sub.currentPeriodEnd &&
      sub.currentPeriodEnd > now
    ) {
      return sub.tier;
    }

    // Past due — entitled during the grace period (30 days from period end)
    if (sub.status === SubscriptionStatus.PAST_DUE && sub.currentPeriodEnd) {
      const graceEnd = new Date(sub.currentPeriodEnd);
      graceEnd.setDate(graceEnd.getDate() + PAST_DUE_GRACE_DAYS);
      if (graceEnd > now) return sub.tier;
    }

    return 'free';
  }

  /**
   * Get limit config for a tier.
   */
  getLimits(tier: Tier): TierLimits {
    return TIER_LIMITS[tier];
  }

  /**
   * Check if user can create a new post. Throws if at monthly OR daily limit.
   * The daily cap is an anti-abuse safeguard — it catches a compromised
   * account that would otherwise exhaust the OpenAI budget in minutes.
   */
  async checkCanGenerate(groupId: string): Promise<void> {
    const tier = await this.getTier(groupId);
    const limits = this.getLimits(tier);

    await this.assertUnderDailyLimit(
      groupId,
      UsageEventType.GENERATION,
      limits.dailyPosts,
      'poszt',
    );

    if (limits.monthlyPosts === null) return;

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const monthlyCount = await this.usageEventModel.count({
      where: {
        groupId,
        eventType: UsageEventType.GENERATION,
        createdAt: { [Op.gte]: thirtyDaysAgo },
      },
    });

    if (monthlyCount >= limits.monthlyPosts) {
      throw new BadRequestException(
        `Elérted a havi poszt limitedet (${limits.monthlyPosts}). Válts Starter csomagra a korlátlan posztokért.`,
      );
    }
  }

  /**
   * Check if user can generate an image. Throws if at daily OR monthly limit.
   */
  async checkCanGenerateImage(groupId: string): Promise<void> {
    const tier = await this.getTier(groupId);
    const limits = this.getLimits(tier);

    await this.assertUnderDailyLimit(
      groupId,
      UsageEventType.IMAGE_GENERATION,
      limits.dailyImageGenerations,
      'képgenerálás',
    );

    if (limits.monthlyImageGenerations === null) return;

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const monthlyCount = await this.usageEventModel.count({
      where: {
        groupId,
        eventType: UsageEventType.IMAGE_GENERATION,
        createdAt: { [Op.gte]: thirtyDaysAgo },
      },
    });

    if (monthlyCount >= limits.monthlyImageGenerations) {
      throw new BadRequestException(
        `Elérted a havi kép limitedet (${limits.monthlyImageGenerations}). Válts magasabb csomagra a több képért.`,
      );
    }
  }

  /**
   * Enforce a per-UTC-day abuse cap on an event type. Skip if the tier
   * has no daily cap configured. The daily cap is independent of the
   * monthly cap: if monthly is unlimited but daily is 200, the 201st
   * request on the same UTC day is rejected regardless of monthly usage.
   *
   * Reset happens at midnight UTC — a compromised account can at worst
   * burn one day's worth before the limit reopens, but the boundary is
   * predictable for normal users (and matches what we promise in the
   * marketing docs: "napi rate limit, éjfélkor resetel UTC").
   */
  private async assertUnderDailyLimit(
    groupId: string,
    eventType: UsageEventType,
    dailyLimit: number | null,
    kindLabel: string,
  ): Promise<void> {
    if (dailyLimit === null) return;

    const dayStart = startOfUtcDay();

    const dailyCount = await this.usageEventModel.count({
      where: {
        groupId,
        eventType,
        createdAt: { [Op.gte]: dayStart },
      },
    });

    if (dailyCount >= dailyLimit) {
      throw new BadRequestException(
        `Elérted a napi ${kindLabel} limitet (${dailyLimit}/nap). A korlát éjfélkor (UTC) automatikusan feloldódik.`,
      );
    }
  }

  /**
   * Get max iterations per post for the current tier.
   */
  async getMaxIterations(groupId: string): Promise<number> {
    const tier = await this.getTier(groupId);
    return this.getLimits(tier).iterationsPerPost;
  }

  /**
   * Log a usage event.
   */
  async logEvent(
    groupId: string,
    userId: string,
    eventType: UsageEventType,
    postId?: string | null,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.usageEventModel.create({
      groupId,
      userId,
      eventType,
      postId: postId ?? null,
      metadata: metadata ?? {},
    });

    if (
      eventType === UsageEventType.GENERATION ||
      eventType === UsageEventType.IMAGE_GENERATION
    ) {
      void this.maybeNotifyLimitReached(groupId, eventType).catch((err) =>
        this.logger.warn(
          `limit_reached notification check failed for ${groupId}: ${(err as Error).message}`,
        ),
      );
    }
  }

  /**
   * Fire a LIMIT_REACHED notification if this event pushed the user exactly
   * to their monthly cap. We only fire on the crossing event (count ===
   * limit), not on every subsequent attempt — the `checkCanGenerate` throw
   * already surfaces the hard-stop to the user in the current request.
   */
  private async maybeNotifyLimitReached(
    groupId: string,
    eventType: UsageEventType,
  ): Promise<void> {
    const tier = await this.getTier(groupId);
    const limits = this.getLimits(tier);
    const limit =
      eventType === UsageEventType.GENERATION
        ? limits.monthlyPosts
        : limits.monthlyImageGenerations;
    if (limit === null) return; // unlimited tier — no cap to hit

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const count = await this.usageEventModel.count({
      where: {
        groupId,
        eventType,
        createdAt: { [Op.gte]: thirtyDaysAgo },
      },
    });

    // Only trigger on the exact crossing — prevents duplicate notifications
    // from concurrent writes and from retries on the same logical action.
    if (count !== limit) return;

    const group = await this.groupModel.findByPk(groupId, {
      attributes: ['organizationId'],
    });
    if (!group) return;

    const kind =
      eventType === UsageEventType.GENERATION ? 'poszt' : 'képgenerálás';

    await this.notifications.send({
      orgId: group.organizationId,
      groupId,
      category: NotificationCategory.LIMIT_REACHED,
      titleKey: 'limit_reached.title',
      bodyKey: 'limit_reached.body',
      titleVars: { kind },
      bodyVars: { kind, used: String(count), limit: String(limit) },
      metadata: { eventType, tier },
    });
  }

  /**
   * Get full usage summary for the dashboard / API.
   */
  async getUsageSummary(groupId: string) {
    const tier = await this.getTier(groupId);
    const limits = this.getLimits(tier);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const dayStart = startOfUtcDay();

    const [
      monthlyPosts,
      monthlyImages,
      dailyPostsUsed,
      dailyImagesUsed,
      reservedPosts,
    ] = await Promise.all([
      this.usageEventModel.count({
        where: {
          groupId,
          eventType: UsageEventType.GENERATION,
          createdAt: { [Op.gte]: thirtyDaysAgo },
        },
      }),
      this.usageEventModel.count({
        where: {
          groupId,
          eventType: UsageEventType.IMAGE_GENERATION,
          createdAt: { [Op.gte]: thirtyDaysAgo },
        },
      }),
      this.usageEventModel.count({
        where: {
          groupId,
          eventType: UsageEventType.GENERATION,
          createdAt: { [Op.gte]: dayStart },
        },
      }),
      this.usageEventModel.count({
        where: {
          groupId,
          eventType: UsageEventType.IMAGE_GENERATION,
          createdAt: { [Op.gte]: dayStart },
        },
      }),
      // Count planned posts scheduled within the next 30 days
      this.postModel.count({
        where: {
          groupId,
          status: PostStatus.PLANNED,
          scheduledFor: {
            [Op.gte]: new Date(),
            [Op.lte]: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          },
        },
      }),
    ]);

    // Project count
    const group = await this.groupModel.findByPk(groupId);
    const projectCount = group
      ? await this.groupModel.count({ where: { organizationId: group.organizationId } })
      : 1;

    // Connection count — TODO: social_connections table
    const connectionCount = 0;

    // Next UTC midnight — when the daily caps reset. Single timestamp for the
    // whole response because both caps share the same boundary.
    const resetsAt = nextUtcDayStart().toISOString();

    return {
      tier,
      monthlyPosts: limits.monthlyPosts !== null
        ? { used: monthlyPosts, reserved: reservedPosts, limit: limits.monthlyPosts }
        : null,
      monthlyImages: limits.monthlyImageGenerations !== null
        ? { used: monthlyImages, limit: limits.monthlyImageGenerations }
        : null,
      dailyPosts: limits.dailyPosts !== null
        ? { used: dailyPostsUsed, limit: limits.dailyPosts, resetsAt }
        : null,
      dailyImages: limits.dailyImageGenerations !== null
        ? { used: dailyImagesUsed, limit: limits.dailyImageGenerations, resetsAt }
        : null,
      connections: { used: connectionCount, limit: limits.connections },
      projects: { used: projectCount, limit: limits.projects },
      platformCharLimits: getPlatformCharLimits(),
    };
  }
}
