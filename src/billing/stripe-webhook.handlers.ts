import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import Stripe from 'stripe';
import { Subscription, SubscriptionStatus, BillingInterval } from './subscription.model';
import { Invoice, InvoiceStatus } from './invoice.model';
import { StripeEvent } from './stripe-event.model';
import { StripeService } from './stripe.service';
import { stripeAmountToMajorUnit } from './stripe-currency-units';
import { Organization } from '../organizations/organization.model';
import { QUEUE_INVOICE_ISSUE, type InvoiceIssueJob } from './billing.queues';
import type { Tier } from './billing.constants';

/**
 * Stripe webhook event handlers.
 *
 * Each handler is idempotent — running it twice with the same event has no
 * additional effect (we still record the event in `stripe_events` to short-circuit
 * the second delivery before the handler runs).
 *
 * Handlers translate Stripe types into our domain models. The Stripe-side
 * is the source of truth; we mirror it locally for fast tier lookups.
 */
@Injectable()
export class StripeWebhookHandlers {
  private readonly logger = new Logger(StripeWebhookHandlers.name);

  constructor(
    @InjectModel(Subscription) private readonly subscriptionModel: typeof Subscription,
    @InjectModel(Invoice) private readonly invoiceModel: typeof Invoice,
    @InjectModel(StripeEvent) private readonly stripeEventModel: typeof StripeEvent,
    @InjectModel(Organization) private readonly organizationModel: typeof Organization,
    @InjectQueue(QUEUE_INVOICE_ISSUE) private readonly invoiceIssueQueue: Queue<InvoiceIssueJob>,
    private readonly stripeService: StripeService,
  ) {}

  /**
   * Top-level dispatcher: idempotency check + event-type routing.
   * Returns true if the event was processed (or already had been), false if skipped.
   */
  async handle(event: Stripe.Event): Promise<boolean> {
    // Idempotency: skip if we already processed this event
    const existing = await this.stripeEventModel.findByPk(event.id);
    if (existing) {
      this.logger.log(`Skipping already-processed event ${event.id} (${event.type})`);
      return true;
    }

    try {
      switch (event.type) {
        case 'customer.subscription.created':
        case 'customer.subscription.updated':
          await this.handleSubscriptionUpsert(event.data.object as Stripe.Subscription);
          break;

        case 'customer.subscription.deleted':
          await this.handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
          break;

        case 'invoice.payment_succeeded':
          await this.handleInvoicePaymentSucceeded(event.data.object as Stripe.Invoice);
          break;

        case 'invoice.payment_failed':
          await this.handleInvoicePaymentFailed(event.data.object as Stripe.Invoice);
          break;

        case 'invoice.upcoming':
          // Fired ~7 days before automatic renewal. Stripe does NOT include
          // an event id in the same way (no `id` field on the invoice yet),
          // so we cannot rely on `stripe_events` idempotency the same way —
          // but we still log it through the same path. Currently a no-op:
          // when email infra is in place, this is where the "renewal coming"
          // notification should fire.
          await this.handleInvoiceUpcoming(event.data.object as Stripe.Invoice);
          break;

        case 'checkout.session.completed':
          // The Subscription itself is created via customer.subscription.created,
          // which we already handle. We log this for observability and so
          // future analytics (conversion funnel, affiliate attribution) can
          // hook in here without changing the dispatcher.
          await this.handleCheckoutSessionCompleted(event.data.object as Stripe.Checkout.Session);
          break;

        default:
          this.logger.debug(`Ignoring unhandled event type: ${event.type}`);
      }

      // Record the event AFTER successful handling
      await this.stripeEventModel.create({
        id: event.id,
        type: event.type,
        payload: event.data.object as unknown as Record<string, unknown>,
      });

      return true;
    } catch (err) {
      this.logger.error(`Failed to handle ${event.type} (${event.id}): ${(err as Error).message}`);
      throw err;
    }
  }

  // ── Subscription handlers ────────────────────────────────

  private async handleSubscriptionUpsert(stripeSub: Stripe.Subscription): Promise<void> {
    const organizationId = (stripeSub.metadata?.organizationId as string | undefined)
      ?? await this.findOrganizationByCustomer(stripeSub.customer);
    if (!organizationId) {
      // Throw — not return — so the event is NOT recorded as processed and
      // Stripe will retry. A silent skip would poison the idempotency table.
      throw new Error(
        `Cannot resolve organizationId for subscription ${stripeSub.id} (customer=${typeof stripeSub.customer === 'string' ? stripeSub.customer : stripeSub.customer.id})`,
      );
    }

    // In Stripe v18 the period dates moved from Subscription onto SubscriptionItem.
    // We use the first item as the source of truth (we always have a single item per sub).
    const firstItem = stripeSub.items.data[0];
    const priceId = firstItem?.price.id;
    const resolved = this.stripeService.resolvePriceId(priceId);
    const tier: Tier = resolved?.tier ?? 'free';
    const interval: BillingInterval | null = resolved?.interval ?? null;

    const periodStartUnix = firstItem?.current_period_start ?? null;
    const periodEndUnix = firstItem?.current_period_end ?? null;

    // Pending downgrade detection: if Stripe has a schedule attached, the
    // subscription is queued to switch to a different price at period end.
    let pendingChangeAt: Date | null = null;
    if (stripeSub.schedule) {
      pendingChangeAt = periodEndUnix ? new Date(periodEndUnix * 1000) : null;
    }

    const update = {
      stripeCustomerId: typeof stripeSub.customer === 'string' ? stripeSub.customer : stripeSub.customer.id,
      stripeSubscriptionId: stripeSub.id,
      stripePriceId: priceId ?? null,
      tier,
      billingInterval: interval,
      status: this.mapStripeStatus(stripeSub.status),
      currentPeriodStart: periodStartUnix ? new Date(periodStartUnix * 1000) : null,
      currentPeriodEnd: periodEndUnix ? new Date(periodEndUnix * 1000) : null,
      cancelAtPeriodEnd: stripeSub.cancel_at_period_end ?? false,
      canceledAt: stripeSub.canceled_at ? new Date(stripeSub.canceled_at * 1000) : null,
      trialEnd: stripeSub.trial_end ? new Date(stripeSub.trial_end * 1000) : null,
      pendingTier: null as Tier | null,
      pendingPriceId: null as string | null,
      pendingChangeAt,
    };

    const existing = await this.subscriptionModel.findOne({
      where: { stripeSubscriptionId: stripeSub.id },
    });

    if (existing) {
      await existing.update(update);
    } else {
      await this.subscriptionModel.create({
        organizationId,
        ...update,
      });
    }
  }

  private async handleSubscriptionDeleted(stripeSub: Stripe.Subscription): Promise<void> {
    const sub = await this.subscriptionModel.findOne({
      where: { stripeSubscriptionId: stripeSub.id },
    });
    if (!sub) {
      this.logger.warn(`Subscription ${stripeSub.id} not found locally on delete`);
      return;
    }

    await sub.update({
      status: SubscriptionStatus.CANCELED,
      canceledAt: stripeSub.canceled_at ? new Date(stripeSub.canceled_at * 1000) : new Date(),
    });
  }

  // ── Invoice handlers ─────────────────────────────────────

  private async handleInvoicePaymentSucceeded(stripeInvoice: Stripe.Invoice): Promise<void> {
    if (!stripeInvoice.customer) {
      this.logger.warn('Invoice payment succeeded event missing customer');
      return;
    }
    const organizationId = await this.findOrganizationByCustomer(stripeInvoice.customer);
    if (!organizationId) {
      throw new Error(
        `Cannot resolve organizationId for invoice ${stripeInvoice.id} (customer=${typeof stripeInvoice.customer === 'string' ? stripeInvoice.customer : stripeInvoice.customer.id})`,
      );
    }

    const stripeInvoiceId = stripeInvoice.id;
    if (!stripeInvoiceId) {
      this.logger.warn('Invoice payment succeeded event missing invoice id');
      return;
    }

    // Bring sub status back to active if it was past_due
    const subRef = this.extractSubscriptionId(stripeInvoice);
    if (subRef) {
      await this.subscriptionModel.update(
        { status: SubscriptionStatus.ACTIVE },
        { where: { stripeSubscriptionId: subRef, status: SubscriptionStatus.PAST_DUE } },
      );
    }

    // Upsert invoice record. Billingo issuance runs asynchronously via the
    // invoice-issue BullMQ queue (see InvoiceIssueWorker), so a Billingo
    // outage does not block customer access to the paid subscription.
    //
    // `amount_total` is stored in MAJOR units (HUF forint, USD dollar, …) —
    // we convert here, at the system boundary, so the rest of the codebase
    // never has to think about Stripe's special-handling-currency quirks.
    const currency = (stripeInvoice.currency ?? 'huf').toLowerCase();
    const amountTotalMajor = stripeAmountToMajorUnit(
      stripeInvoice.amount_paid ?? stripeInvoice.amount_due ?? 0,
      currency,
    );

    const existing = await this.invoiceModel.findOne({
      where: { stripeInvoiceId },
    });
    if (existing) {
      await existing.update({
        status: InvoiceStatus.PAID,
        amountTotal: amountTotalMajor,
      });
      // Re-enqueue Billingo issuance ONLY if it hasn't been issued yet —
      // avoids creating duplicate Billingo invoices on webhook re-deliveries.
      if (!existing.providerInvoiceId) {
        await this.enqueueInvoiceIssue({
          organizationId,
          localInvoiceId: existing.id,
          stripeInvoiceId,
        });
      }
      return;
    }

    const created = await this.invoiceModel.create({
      organizationId,
      stripeInvoiceId,
      amountTotal: amountTotalMajor,
      currency,
      status: InvoiceStatus.PAID,
      issuedAt: stripeInvoice.created ? new Date(stripeInvoice.created * 1000) : new Date(),
    });

    await this.enqueueInvoiceIssue({
      organizationId,
      localInvoiceId: created.id,
      stripeInvoiceId,
    });
  }

  /**
   * Enqueue a Billingo issuance job. Wrapped in try/catch so a Redis outage
   * does NOT cause the webhook handler to throw — the local invoices row is
   * already persisted, and a manual re-trigger or the next webhook will
   * pick it up. The webhook returning 200 to Stripe is more important than
   * the queue being available.
   */
  private async enqueueInvoiceIssue(job: InvoiceIssueJob): Promise<void> {
    try {
      // Use the localInvoiceId as the BullMQ jobId for natural deduplication:
      // re-deliveries of the same webhook produce the same jobId, and BullMQ
      // skips duplicate jobIds by default.
      await this.invoiceIssueQueue.add('issue', job, { jobId: job.localInvoiceId });
      this.logger.log(
        `Enqueued Billingo issuance for invoice ${job.localInvoiceId} (stripe=${job.stripeInvoiceId})`,
      );
    } catch (err) {
      this.logger.error(
        `Failed to enqueue invoice issuance for ${job.localInvoiceId}: ${(err as Error).message}. ` +
          `The invoices row is persisted; a manual re-trigger will pick it up.`,
      );
    }
  }

  private async handleInvoicePaymentFailed(stripeInvoice: Stripe.Invoice): Promise<void> {
    const subId = this.extractSubscriptionId(stripeInvoice);
    if (!subId) return;

    await this.subscriptionModel.update(
      { status: SubscriptionStatus.PAST_DUE },
      { where: { stripeSubscriptionId: subId } },
    );
  }

  /**
   * Pre-renewal heads-up. Fires ~7 days before Stripe attempts the next charge.
   * No DB mutation — this exists so we can later send "renewal coming" emails
   * (e.g. cards-about-to-expire warnings) without re-plumbing the dispatcher.
   *
   * TODO(notifications): when the email/notification dispatcher exists, look up
   * the org via `findOrganizationByCustomer` and enqueue a "renewal_upcoming"
   * notification with `currentPeriodEnd` + amount.
   */
  private async handleInvoiceUpcoming(stripeInvoice: Stripe.Invoice): Promise<void> {
    const customerRef = stripeInvoice.customer;
    const customerId = typeof customerRef === 'string' ? customerRef : customerRef?.id;
    const amount = stripeInvoice.amount_due ?? 0;
    const currency = stripeInvoice.currency ?? 'huf';
    this.logger.log(
      `Upcoming invoice for customer=${customerId ?? 'unknown'} amount=${amount} ${currency.toUpperCase()}`,
    );
  }

  /**
   * Stripe Checkout finished and the subscription is being created. The actual
   * Subscription row is upserted by `customer.subscription.created`, so this
   * handler is informational only — useful for conversion funnel analytics
   * (affiliate attribution via `client_reference_id`, time-to-first-payment).
   */
  private async handleCheckoutSessionCompleted(session: Stripe.Checkout.Session): Promise<void> {
    const customerRef = session.customer;
    const customerId = typeof customerRef === 'string' ? customerRef : customerRef?.id;
    const orgId = (session.metadata?.organizationId as string | undefined) ?? null;
    this.logger.log(
      `Checkout session completed: session=${session.id} customer=${customerId ?? 'unknown'} org=${orgId ?? 'unknown'} ref=${session.client_reference_id ?? '-'}`,
    );
  }

  /**
   * Extract subscription ID from an invoice. In Stripe v18 the subscription
   * link moved from `invoice.subscription` to `invoice.parent.subscription_details.subscription`.
   */
  private extractSubscriptionId(stripeInvoice: Stripe.Invoice): string | null {
    const sd = stripeInvoice.parent?.subscription_details?.subscription;
    if (!sd) return null;
    return typeof sd === 'string' ? sd : sd.id;
  }

  // ── Helpers ─────────────────────────────────────────────

  private async findOrganizationByCustomer(
    customer: string | Stripe.Customer | Stripe.DeletedCustomer,
  ): Promise<string | null> {
    const customerId = typeof customer === 'string' ? customer : customer.id;

    // Primary lookup: organizations.stripe_customer_id (set when the Stripe
    // customer is first created in BillingCheckoutService.ensureStripeCustomer).
    // This works on the very first subscription, before any Subscription row exists.
    const org = await this.organizationModel.findOne({
      where: { stripeCustomerId: customerId },
    });
    if (org) return org.id;

    // Fallback: look up via an existing subscription row (covers older orgs
    // whose customer ID was only ever stored on the subscription).
    const sub = await this.subscriptionModel.findOne({
      where: { stripeCustomerId: customerId },
      order: [['createdAt', 'DESC']],
    });
    return sub?.organizationId ?? null;
  }

  private mapStripeStatus(status: Stripe.Subscription.Status): SubscriptionStatus {
    switch (status) {
      case 'trialing': return SubscriptionStatus.TRIALING;
      case 'active': return SubscriptionStatus.ACTIVE;
      case 'past_due': return SubscriptionStatus.PAST_DUE;
      case 'canceled': return SubscriptionStatus.CANCELED;
      case 'incomplete':
      case 'incomplete_expired':
        return SubscriptionStatus.INCOMPLETE;
      case 'unpaid': return SubscriptionStatus.UNPAID;
      case 'paused': return SubscriptionStatus.CANCELED; // treat as canceled for our purposes
      default: return SubscriptionStatus.INCOMPLETE;
    }
  }
}
