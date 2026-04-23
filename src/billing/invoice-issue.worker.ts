import { Logger } from '@nestjs/common';
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QUEUE_INVOICE_ISSUE, type InvoiceIssueJob } from './billing.queues';
import {
  InvoiceIssuerService,
  MissingBillingProfileError,
} from './invoice-issuer.service';
import { BillingoApiError } from './billingo.service';

/**
 * BullMQ worker for issuing Billingo e-invoices after a successful Stripe charge.
 *
 * The Stripe webhook handler creates the local `invoices` row (status='paid')
 * and enqueues a job here. This worker calls the Billingo API and updates
 * the row with the issued invoice id + number + PDF URL.
 *
 * Failure handling:
 *   - `MissingBillingProfileError` → fail the job IMMEDIATELY (no retries):
 *     retrying is pointless until the user fills out their profile. The
 *     pending invoice stays in the DB and the next webhook (or a manual
 *     re-trigger) will pick it up.
 *   - `BillingoApiError` with 4xx (non-retryable) → fail immediately.
 *   - Anything else (5xx, network error, BillingoApiError 5xx/408/429) → throw
 *     so BullMQ applies the configured exponential backoff.
 *   - On final attempt failure → admin warning log (TODO: notification dispatcher).
 */
@Processor(QUEUE_INVOICE_ISSUE, { concurrency: 3 })
export class InvoiceIssueWorker extends WorkerHost {
  private readonly logger = new Logger(InvoiceIssueWorker.name);

  constructor(private readonly issuer: InvoiceIssuerService) {
    super();
  }

  async process(job: Job<InvoiceIssueJob>): Promise<void> {
    const { localInvoiceId, organizationId, stripeInvoiceId } = job.data;
    this.logger.log(
      `Processing invoice-issue job (attempt ${job.attemptsMade + 1}/${job.opts.attempts ?? '?'}): ` +
        `localInvoiceId=${localInvoiceId} stripe=${stripeInvoiceId} org=${organizationId}`,
    );

    try {
      await this.issuer.issueForLocalInvoice(localInvoiceId);
    } catch (err) {
      if (err instanceof MissingBillingProfileError) {
        // Permanent failure — no point retrying.
        this.logger.warn(
          `Skipping invoice issuance for org ${organizationId}: no billing_profile. ` +
            `User must fill it out, then re-trigger manually or wait for next webhook.`,
        );
        // Throw an UnrecoverableError so BullMQ stops retrying.
        // (Implemented by setting attempts=1 effectively via discard.)
        await job.discard();
        throw err;
      }

      if (err instanceof BillingoApiError && !err.isRetryable) {
        this.logger.error(
          `Permanent Billingo error (non-retryable, status=${err.status}): ${err.message}`,
        );
        await job.discard();
        throw err;
      }

      // Retryable — let BullMQ handle the backoff
      this.logger.warn(`Transient error issuing invoice ${localInvoiceId}: ${(err as Error).message}`);
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<InvoiceIssueJob>, err: Error): Promise<void> {
    const attempts = job.opts.attempts ?? 1;
    if (job.attemptsMade >= attempts) {
      // Final attempt failed → escalate to admin.
      // TODO(notifications): plug into notification dispatcher when email/slack infra exists.
      this.logger.error(
        `[ADMIN] Invoice issuance FAILED after ${attempts} attempts: ` +
          `localInvoiceId=${job.data.localInvoiceId} org=${job.data.organizationId} ` +
          `stripe=${job.data.stripeInvoiceId} error=${err.message}`,
      );
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<InvoiceIssueJob>): void {
    this.logger.log(
      `Invoice issued successfully: localInvoiceId=${job.data.localInvoiceId} stripe=${job.data.stripeInvoiceId}`,
    );
  }
}
