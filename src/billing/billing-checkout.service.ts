import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { ConfigService } from '@nestjs/config';
import { Group } from '../groups/group.model';
import { Organization } from '../organizations/organization.model';
import { Subscription } from './subscription.model';
import { BillingProfile } from './billing-profile.model';
import { StripeService } from './stripe.service';
import type { Tier } from './billing.constants';
import type { BillingInterval } from './subscription.model';

/**
 * Orchestrates Stripe Checkout / Customer Portal flows for an organization.
 *
 * Key responsibility: ensure a Stripe customer exists for the org (creating
 * one on first call), then hand off to StripeService for the actual API calls.
 */
@Injectable()
export class BillingCheckoutService {
  private readonly logger = new Logger(BillingCheckoutService.name);

  constructor(
    @InjectModel(Group) private readonly groupModel: typeof Group,
    @InjectModel(Organization) private readonly organizationModel: typeof Organization,
    @InjectModel(Subscription) private readonly subscriptionModel: typeof Subscription,
    @InjectModel(BillingProfile) private readonly billingProfileModel: typeof BillingProfile,
    private readonly stripeService: StripeService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Get-or-create the Stripe customer for an organization.
   * Stores the customer ID on the Organization row so subsequent calls are cheap.
   */
  async ensureStripeCustomer(organizationId: string): Promise<string> {
    const org = await this.organizationModel.findByPk(organizationId);
    if (!org) throw new NotFoundException('Organization not found');

    if (org.stripeCustomerId) return org.stripeCustomerId;

    // Try to use the billing profile email if present, otherwise fall back
    // to a placeholder. Stripe accepts any email — it's only used for receipts.
    const profile = await this.billingProfileModel.findOne({
      where: { organizationId },
    });
    const email = profile?.email ?? `org-${organizationId}@goatpilot.local`;
    const name = profile?.legalName ?? org.name;

    const customer = await this.stripeService.createCustomer({
      organizationId,
      email,
      name,
    });

    await org.update({ stripeCustomerId: customer.id });
    this.logger.log(`Created Stripe customer ${customer.id} for organization ${organizationId}`);
    return customer.id;
  }

  /**
   * Create a Stripe Checkout session for upgrading the org's subscription.
   * The user is redirected to Stripe-hosted checkout via the returned URL.
   *
   * Pre-condition: a `billing_profile` must exist for the org. The frontend
   * is expected to check `GET /billing/profile` first and open the
   * BillingProfile modal if missing — but we also enforce it here as a
   * safety net (race conditions, direct API consumers, future API clients).
   * The error is thrown with a structured `code: 'BILLING_PROFILE_REQUIRED'`
   * so the frontend can detect this specific failure and reopen the modal.
   */
  async createCheckoutSession(params: {
    groupId: string;
    tier: Tier;
    billingInterval: BillingInterval;
    successUrl?: string;
    cancelUrl?: string;
  }): Promise<{ url: string }> {
    const organizationId = await this.resolveOrganizationId(params.groupId);

    // Gate 1: billing profile must exist (NAV e-számla data) before we
    // hand the user off to Stripe Checkout.
    const profile = await this.billingProfileModel.findOne({
      where: { organizationId },
    });
    if (!profile) {
      throw new BadRequestException({
        code: 'BILLING_PROFILE_REQUIRED',
        message: 'Töltsd ki a számlázási adatokat a folytatáshoz.',
      });
    }

    const customerId = await this.ensureStripeCustomer(organizationId);

    const priceId = this.stripeService.getPriceId(params.tier, params.billingInterval);
    if (!priceId) {
      throw new BadRequestException(
        `No Stripe price configured for ${params.tier}/${params.billingInterval}`,
      );
    }

    const successUrl = params.successUrl
      ?? this.config.get<string>('BILLING_SUCCESS_URL')
      ?? 'http://localhost:3000/settings/billing?upgrade=success';
    const cancelUrl = params.cancelUrl
      ?? this.config.get<string>('BILLING_CANCEL_URL')
      ?? 'http://localhost:3000/settings/billing?upgrade=canceled';

    const session = await this.stripeService.createCheckoutSession({
      customerId,
      priceId,
      successUrl,
      cancelUrl,
      organizationId,
    });

    if (!session.url) {
      throw new BadRequestException('Stripe did not return a checkout URL');
    }
    return { url: session.url };
  }

  /**
   * Create a Stripe Customer Portal session for managing the existing subscription.
   * The user can change plan, update payment method, cancel, etc. on Stripe-hosted UI.
   */
  async createPortalSession(params: {
    groupId: string;
    returnUrl?: string;
  }): Promise<{ url: string }> {
    const organizationId = await this.resolveOrganizationId(params.groupId);
    const org = await this.organizationModel.findByPk(organizationId);

    if (!org?.stripeCustomerId) {
      throw new BadRequestException(
        'No Stripe customer for this organization. Subscribe first.',
      );
    }

    const returnUrl = params.returnUrl
      ?? this.config.get<string>('BILLING_SUCCESS_URL')
      ?? 'http://localhost:3000/settings/billing';

    const session = await this.stripeService.createPortalSession({
      customerId: org.stripeCustomerId,
      returnUrl,
    });

    return { url: session.url };
  }

  /**
   * Return the most recent subscription state for an organization, or a synthetic
   * "free" placeholder when no subscription exists.
   */
  async getSubscriptionState(groupId: string) {
    const organizationId = await this.resolveOrganizationId(groupId);
    const sub = await this.subscriptionModel.findOne({
      where: { organizationId },
      order: [['createdAt', 'DESC']],
    });

    if (!sub) {
      return {
        tier: 'free' as Tier,
        status: 'active',
        billingInterval: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        trialEnd: null,
        pendingTier: null,
        pendingChangeAt: null,
      };
    }

    return {
      tier: sub.tier,
      status: sub.status,
      billingInterval: sub.billingInterval,
      currentPeriodEnd: sub.currentPeriodEnd,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      trialEnd: sub.trialEnd,
      pendingTier: sub.pendingTier,
      pendingChangeAt: sub.pendingChangeAt,
    };
  }

  private async resolveOrganizationId(groupId: string): Promise<string> {
    const group = await this.groupModel.findByPk(groupId);
    if (!group) throw new NotFoundException('Group not found');
    return group.organizationId;
  }
}
