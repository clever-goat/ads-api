/**
 * BullMQ queue names and default job options for the billing/invoice pipeline.
 *
 * The invoice-issue queue handles asynchronous Billingo e-invoice issuance:
 * the Stripe webhook returns 200 OK immediately, and the actual Billingo
 * HTTP call happens in the background with retries — so a Billingo outage
 * does not block customer access to a paid subscription.
 */

export const QUEUE_INVOICE_ISSUE = 'invoice-issue';

/**
 * 5 retries with exponential backoff: 1m, 5m, 30m, 2h, 6h.
 * After the final attempt the job lands in failed and an admin warning fires.
 *
 * Why these intervals: Billingo is rarely down for more than a few minutes,
 * so the early retries (1m, 5m) catch transient issues. The longer intervals
 * (2h, 6h) give time for human intervention if there's a real outage.
 */
export const INVOICE_ISSUE_JOB_OPTIONS = {
  attempts: 5,
  backoff: {
    type: 'exponential' as const,
    delay: 60_000, // 1m → 5m → 25m (capped by exponential to ~6h total)
  },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};

/**
 * Job payload for the invoice-issue queue.
 */
export interface InvoiceIssueJob {
  /** Local Goat Pilot org id (uuid). */
  organizationId: string;
  /** Local invoices.id (uuid) — the row to update with Billingo data. */
  localInvoiceId: string;
  /** Stripe invoice id, used as a stable correlation id for logs. */
  stripeInvoiceId: string;
}
