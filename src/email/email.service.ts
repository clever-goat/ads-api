import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

export interface EmailJob {
  to: string;
  subject: string;
  html: string;
}

const MAX_QUEUE_SIZE = 1000;
const BATCH_SIZE = 10;
const BATCH_INTERVAL_MS = 1000;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 5000;

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private resend: Resend | null = null;
  private readonly fromAddress: string;
  private queue: EmailJob[] = [];
  private processing = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly config: ConfigService) {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    this.fromAddress = this.config.get<string>('EMAIL_FROM') ?? 'Goat Pilot <notifications@goatpilot.hu>';

    if (apiKey) {
      this.resend = new Resend(apiKey);
      this.startProcessor();
      this.logger.log('Email service initialized with Resend');
    } else {
      this.logger.warn('RESEND_API_KEY not set — email sending disabled');
    }
  }

  /**
   * Enqueue an email for async delivery. Non-blocking.
   */
  enqueue(job: EmailJob): void {
    if (!this.resend) {
      this.logger.debug(`Email skipped (no provider): ${job.subject} → ${job.to}`);
      return;
    }
    if (this.queue.length >= MAX_QUEUE_SIZE) {
      this.logger.warn(`Email queue full (${MAX_QUEUE_SIZE}), dropping: ${job.subject} → ${job.to}`);
      return;
    }
    this.queue.push(job);
  }

  /**
   * Enqueue multiple emails at once.
   */
  enqueueBatch(jobs: EmailJob[]): void {
    for (const job of jobs) {
      this.enqueue(job);
    }
  }

  private startProcessor(): void {
    this.timer = setInterval(() => this.processBatch(), BATCH_INTERVAL_MS);
  }

  private async processBatch(): Promise<void> {
    if (this.processing || this.queue.length === 0) return;
    this.processing = true;

    const batch = this.queue.splice(0, BATCH_SIZE);

    for (const job of batch) {
      await this.sendWithRetry(job);
    }

    this.processing = false;
  }

  private async sendWithRetry(job: EmailJob, attempt = 1): Promise<void> {
    try {
      await this.resend!.emails.send({
        from: this.fromAddress,
        to: job.to,
        subject: job.subject,
        html: job.html,
      });
      this.logger.debug(`Email sent: ${job.subject} → ${job.to}`);
    } catch (error) {
      if (attempt < MAX_RETRIES) {
        this.logger.warn(`Email failed (attempt ${attempt}/${MAX_RETRIES}): ${job.subject} → ${job.to}`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * attempt));
        return this.sendWithRetry(job, attempt + 1);
      }
      this.logger.error(`Email permanently failed: ${job.subject} → ${job.to}`, (error as Error).stack);
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    if (this.queue.length > 0) {
      this.logger.warn(`Email service shutting down with ${this.queue.length} unsent emails`);
    }
  }
}
