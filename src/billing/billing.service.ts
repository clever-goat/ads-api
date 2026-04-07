import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { UsageEvent, UsageEventType } from '../usage/usage-event.model';
import { Group } from '../groups/group.model';
import { Post, PostStatus } from '../posts/post.model';
import { Tier, TierLimits, TIER_LIMITS } from './billing.constants';
import { getPlatformCharLimits } from '../platform/platform.constants';

@Injectable()
export class BillingService {
  constructor(
    @InjectModel(UsageEvent)
    private readonly usageEventModel: typeof UsageEvent,
    @InjectModel(Group)
    private readonly groupModel: typeof Group,
    @InjectModel(Post)
    private readonly postModel: typeof Post,
  ) {}

  /**
   * Get the current tier for an organization.
   * TODO: Read from Stripe subscription via Organization model.
   */
  async getTier(groupId: string): Promise<Tier> {
    return 'free';
  }

  /**
   * Get limit config for a tier.
   */
  getLimits(tier: Tier): TierLimits {
    return TIER_LIMITS[tier];
  }

  /**
   * Check if user can create a new post. Throws if at monthly limit.
   */
  async checkCanGenerate(groupId: string): Promise<void> {
    const tier = await this.getTier(groupId);
    const limits = this.getLimits(tier);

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
   * Check if user can generate an image. Throws if at limit.
   */
  async checkCanGenerateImage(groupId: string): Promise<void> {
    const tier = await this.getTier(groupId);
    const limits = this.getLimits(tier);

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
  }

  /**
   * Get full usage summary for the dashboard / API.
   */
  async getUsageSummary(groupId: string) {
    const tier = await this.getTier(groupId);
    const limits = this.getLimits(tier);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [monthlyPosts, monthlyImages, reservedPosts] = await Promise.all([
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

    return {
      tier,
      monthlyPosts: limits.monthlyPosts !== null
        ? { used: monthlyPosts, reserved: reservedPosts, limit: limits.monthlyPosts }
        : null,
      monthlyImages: limits.monthlyImageGenerations !== null
        ? { used: monthlyImages, limit: limits.monthlyImageGenerations }
        : null,
      connections: { used: connectionCount, limit: limits.connections },
      projects: { used: projectCount, limit: limits.projects },
      platformCharLimits: getPlatformCharLimits(),
    };
  }
}
