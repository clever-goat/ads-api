import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import type { Tier } from './billing.constants';
import type { BillingInterval } from './subscription.model';

/**
 * Thin wrapper around the Stripe SDK.
 *
 * Centralizes:
 * - Stripe client construction (single instance, lazy-init from config)
 * - Tier ↔ price ID mapping (paid tiers only — Free has no Stripe price)
 * - Webhook signature verification
 * - Checkout / Customer Portal session helpers
 *
 * Returns native Stripe types — callers translate to domain models.
 */
@Injectable()
export class StripeService {
  private readonly logger = new Logger(StripeService.name);
  private clientInstance: Stripe | null = null;

  constructor(private readonly config: ConfigService) {}

  /** Lazily build the Stripe client. Returns null if no secret key is configured. */
  get client(): Stripe {
    if (!this.clientInstance) {
      const secretKey = this.config.get<string>('STRIPE_SECRET_KEY');
      if (!secretKey) {
        throw new BadRequestException(
          'Stripe is not configured. Set STRIPE_SECRET_KEY in your environment.',
        );
      }
      this.clientInstance = new Stripe(secretKey, {
        apiVersion: '2025-08-27.basil',
        typescript: true,
      });
    }
    return this.clientInstance;
  }

  /** True if Stripe credentials are present in the environment. */
  isConfigured(): boolean {
    return !!this.config.get<string>('STRIPE_SECRET_KEY');
  }

  // ── Tier ↔ price ID mapping ──────────────────────────────

  /**
   * Map a (tier, interval) pair to its configured Stripe price ID.
   * Free tier has no price (returns null).
   */
  getPriceId(tier: Tier, interval: BillingInterval): string | null {
    if (tier === 'free') return null;
    const key = `STRIPE_PRICE_${tier.toUpperCase()}_${interval.toUpperCase()}LY`;
    const priceId = this.config.get<string>(key);
    if (!priceId) {
      this.logger.warn(`No Stripe price configured for ${tier}/${interval} (env var: ${key})`);
      return null;
    }
    return priceId;
  }

  /**
   * Reverse lookup: given a Stripe price ID, what tier+interval is it?
   * Used by webhook handlers to figure out what plan a sub belongs to.
   */
  resolvePriceId(priceId: string | null | undefined): { tier: Tier; interval: BillingInterval } | null {
    if (!priceId) return null;
    const tiers: Tier[] = ['starter', 'pro', 'agency'];
    const intervals: BillingInterval[] = ['month', 'year'];
    for (const tier of tiers) {
      for (const interval of intervals) {
        if (this.getPriceId(tier, interval) === priceId) {
          return { tier, interval };
        }
      }
    }
    return null;
  }

  // ── Customer ─────────────────────────────────────────────

  async createCustomer(params: {
    organizationId: string;
    email: string;
    name?: string;
  }): Promise<Stripe.Customer> {
    return this.client.customers.create({
      email: params.email,
      name: params.name,
      metadata: { organizationId: params.organizationId },
    });
  }

  // ── Checkout & portal sessions ───────────────────────────

  async createCheckoutSession(params: {
    customerId: string;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
    organizationId: string;
    clientReferenceId?: string; // for affiliate tracking (Rewardful)
  }): Promise<Stripe.Checkout.Session> {
    return this.client.checkout.sessions.create({
      mode: 'subscription',
      customer: params.customerId,
      line_items: [{ price: params.priceId, quantity: 1 }],
      success_url: params.successUrl,
      cancel_url: params.cancelUrl,
      client_reference_id: params.clientReferenceId,
      allow_promotion_codes: true,
      // Stamp organizationId on both the Checkout Session and the Subscription
      // it creates so webhook handlers can resolve the org without a DB lookup.
      metadata: { organizationId: params.organizationId },
      subscription_data: {
        metadata: { organizationId: params.organizationId },
      },
    });
  }

  async createPortalSession(params: {
    customerId: string;
    returnUrl: string;
  }): Promise<Stripe.BillingPortal.Session> {
    return this.client.billingPortal.sessions.create({
      customer: params.customerId,
      return_url: params.returnUrl,
    });
  }

  // ── Webhook signature verification ───────────────────────

  /**
   * Replay protection window for Stripe webhooks. Stripe signs every event
   * with `v1,t=<timestamp>,...`; if the timestamp is older than this many
   * seconds, constructEvent throws (protecting against a stolen payload
   * being re-sent later). Stripe's docs recommend 300s, which is also the
   * SDK default — we pass it explicitly to make the intent obvious.
   */
  private readonly WEBHOOK_TOLERANCE_SECONDS = 300;

  /**
   * Verify a webhook payload against the Stripe signature header AND ensure
   * the event timestamp falls within the replay tolerance window. Throws if
   * either check fails.
   */
  constructWebhookEvent(rawBody: Buffer | string, signature: string): Stripe.Event {
    const webhookSecret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!webhookSecret) {
      throw new BadRequestException('STRIPE_WEBHOOK_SECRET is not configured');
    }
    return this.client.webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret,
      this.WEBHOOK_TOLERANCE_SECONDS,
    );
  }
}
