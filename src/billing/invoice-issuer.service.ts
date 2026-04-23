import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { format } from 'date-fns';
import { hu } from 'date-fns/locale';
import { BillingProfile } from './billing-profile.model';
import { Invoice, InvoiceStatus } from './invoice.model';
import { Subscription } from './subscription.model';
import { BillingoService, BillingoApiError } from './billingo.service';
import type {
  BillingoCreateDocumentRequest,
  BillingoCreatePartnerRequest,
  BillingoTaxType,
} from './billingo.dto';
import type { Tier } from './billing.constants';

/**
 * High-level invoice issuance orchestration.
 *
 * Bridges the local domain (Stripe-paid `invoices` row, `BillingProfile`,
 * `Subscription`) and the Billingo API. The webhook handler enqueues a job;
 * the BullMQ worker calls `issueForLocalInvoice()`, which:
 *
 *   1. Loads the local invoice + billing profile + subscription
 *   2. Ensures a Billingo Partner exists (creates + caches the id on first use)
 *   3. Creates a Billingo Document (e-invoice, paid, online_bankcard, HU 27%)
 *   4. Persists the Billingo invoice id + number on the local row
 *
 * On Billingo errors:
 *   - 4xx (permanent): rethrow → BullMQ marks the job failed
 *   - 5xx / 408 / 429 (transient): rethrow → BullMQ retries with backoff
 *
 * The local `invoices` row is **always** created upstream by the webhook
 * handler with `status='paid'` (Stripe-paid is the truth). The presence of
 * `providerInvoiceId` indicates whether Billingo issuance succeeded.
 */
@Injectable()
export class InvoiceIssuerService {
  private readonly logger = new Logger(InvoiceIssuerService.name);

  constructor(
    @InjectModel(Invoice) private readonly invoiceModel: typeof Invoice,
    @InjectModel(BillingProfile) private readonly billingProfileModel: typeof BillingProfile,
    @InjectModel(Subscription) private readonly subscriptionModel: typeof Subscription,
    private readonly billingo: BillingoService,
  ) {}

  /**
   * Main entry point. Idempotent: if the local row already has a
   * `providerInvoiceId`, the method returns early without re-issuing.
   */
  async issueForLocalInvoice(localInvoiceId: string): Promise<void> {
    const invoice = await this.invoiceModel.findByPk(localInvoiceId);
    if (!invoice) {
      throw new NotFoundException(`Local invoice ${localInvoiceId} not found`);
    }
    if (invoice.providerInvoiceId) {
      this.logger.log(
        `Local invoice ${localInvoiceId} already has providerInvoiceId=${invoice.providerInvoiceId}, skipping`,
      );
      return;
    }

    const profile = await this.billingProfileModel.findOne({
      where: { organizationId: invoice.organizationId },
    });
    if (!profile) {
      // No billing profile → permanent failure. The user has to fill it out.
      // We do NOT throw a generic error here — we throw a specific one so
      // the worker can decide to fail the job (no point retrying).
      throw new MissingBillingProfileError(invoice.organizationId);
    }

    // Find the subscription that this invoice belongs to (for tier + period
    // info — used in the line item description).
    const subscription = await this.subscriptionModel.findOne({
      where: { organizationId: invoice.organizationId },
      order: [['createdAt', 'DESC']],
    });

    // ── Step 1: ensure Partner exists in Billingo ──
    let partnerId = profile.providerPartnerId ? Number(profile.providerPartnerId) : null;
    if (!partnerId) {
      const partnerReq = this.buildPartnerRequest(profile);
      this.logger.log(`Creating Billingo Partner for org ${invoice.organizationId}`);
      const partner = await this.billingo.createPartner(partnerReq);
      partnerId = partner.id;
      await profile.update({ providerPartnerId: String(partnerId) });
      this.logger.log(`Cached Billingo Partner id=${partnerId} on billing_profile ${profile.id}`);
    }

    // ── Step 2: create Document ──
    const docReq = this.buildDocumentRequest({
      invoice,
      profile,
      subscription,
      partnerId,
    });

    let document;
    try {
      document = await this.billingo.createDocument(docReq);
    } catch (err) {
      if (err instanceof BillingoApiError && !err.isRetryable) {
        this.logger.error(
          `Permanent Billingo error issuing invoice ${localInvoiceId}: ${err.message}`,
        );
      }
      throw err;
    }

    // ── Step 3: persist the Billingo identifiers on the local row ──
    await invoice.update({
      providerInvoiceId: String(document.id),
      providerInvoiceNumber: document.invoice_number,
      invoicePdfUrl: document.invoice_url ?? null,
      issuedAt: invoice.issuedAt ?? new Date(),
      status: InvoiceStatus.PAID,
    });

    this.logger.log(
      `Issued Billingo invoice ${document.invoice_number} (id=${document.id}) for local invoice ${localInvoiceId}`,
    );
  }

  // ── Mappers ─────────────────────────────────────────────────

  private buildPartnerRequest(profile: BillingProfile): BillingoCreatePartnerRequest {
    return {
      name: profile.legalName,
      address: {
        country_code: profile.country,
        post_code: profile.postalCode,
        city: profile.city,
        address: profile.addressLine,
      },
      taxcode: profile.taxNumber ?? undefined,
      tax_type: this.resolveTaxType(profile),
      emails: [profile.email],
    };
  }

  private resolveTaxType(profile: BillingProfile): BillingoTaxType {
    if (!profile.isCompany) return 'private_person';
    if (profile.country === 'HU') return 'domestic_company';
    return 'foreign_company';
  }

  private buildDocumentRequest(args: {
    invoice: Invoice;
    profile: BillingProfile;
    subscription: Subscription | null;
    partnerId: number;
  }): BillingoCreateDocumentRequest {
    const { invoice, subscription, partnerId } = args;

    const today = new Date();
    const isoDate = (d: Date) => format(d, 'yyyy-MM-dd');

    // `invoice.amountTotal` is stored in the MAJOR currency unit (HUF forint,
    // USD dollar, …) — the Stripe smallest-unit → major-unit conversion happens
    // at the webhook boundary in `StripeWebhookHandlers`. We can pass it through
    // to Billingo unchanged.
    //
    // The amount is treated as GROSS (Hungarian retail prices include VAT),
    // and Billingo derives the net + VAT split via `unit_price_type='gross'`
    // + `vat='27%'`.
    const grossAmount = invoice.amountTotal;

    return {
      partner_id: partnerId,
      block_id: this.billingo.getBlockId(),
      type: 'invoice',
      fulfillment_date: isoDate(today),
      due_date: isoDate(today),
      payment_method: 'online_bankcard',
      language: 'hu',
      currency: (invoice.currency.toUpperCase() as 'HUF') || 'HUF',
      electronic: true,
      paid: true,
      vendor_id: invoice.id,
      items: [
        {
          name: this.buildLineItemName(subscription),
          quantity: 1,
          unit: 'db',
          unit_price: grossAmount,
          unit_price_type: 'gross',
          vat: '27%',
        },
      ],
      comment: `Stripe invoice: ${invoice.stripeInvoiceId}`,
    };
  }

  private buildLineItemName(subscription: Subscription | null): string {
    if (!subscription) return 'Goat Pilot előfizetés';

    const tierLabel = TIER_DISPLAY[subscription.tier] ?? subscription.tier;
    const intervalLabel = subscription.billingInterval === 'year' ? 'éves' : 'havi';

    if (subscription.currentPeriodStart && subscription.currentPeriodEnd) {
      const start = format(subscription.currentPeriodStart, 'yyyy. MMM d.', { locale: hu });
      const end = format(subscription.currentPeriodEnd, 'yyyy. MMM d.', { locale: hu });
      return `Goat Pilot ${tierLabel} — ${intervalLabel} előfizetés (${start} – ${end})`;
    }

    return `Goat Pilot ${tierLabel} — ${intervalLabel} előfizetés`;
  }
}

const TIER_DISPLAY: Record<Tier, string> = {
  free: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  agency: 'Agency',
};

/**
 * Thrown when the org has no `billing_profile`. Used by the worker to
 * decide that retrying is pointless until the user fills it out.
 */
export class MissingBillingProfileError extends Error {
  constructor(public readonly organizationId: string) {
    super(`No billing_profile for organization ${organizationId}`);
    this.name = 'MissingBillingProfileError';
  }
}
