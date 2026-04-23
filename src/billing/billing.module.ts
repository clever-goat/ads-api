import { Module, Global } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { SequelizeModule } from '@nestjs/sequelize';
import { BillingService } from './billing.service';
import { BillingProfileService } from './billing-profile.service';
import { InvoiceService } from './invoice.service';
import { BillingCheckoutService } from './billing-checkout.service';
import { StripeService } from './stripe.service';
import { StripeWebhookHandlers } from './stripe-webhook.handlers';
import { BillingoService } from './billingo.service';
import { InvoiceIssuerService } from './invoice-issuer.service';
import { InvoiceIssueWorker } from './invoice-issue.worker';
import { BillingController } from './billing.controller';
import { StripeWebhookController } from './stripe-webhook.controller';
import { UsageEvent } from '../usage/usage-event.model';
import { Group } from '../groups/group.model';
import { Post } from '../posts/post.model';
import { Organization } from '../organizations/organization.model';
import { Subscription } from './subscription.model';
import { BillingProfile } from './billing-profile.model';
import { StripeEvent } from './stripe-event.model';
import { Invoice } from './invoice.model';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_INVOICE_ISSUE, INVOICE_ISSUE_JOB_OPTIONS } from './billing.queues';

@Global()
@Module({
  imports: [
    SequelizeModule.forFeature([
      UsageEvent,
      Group,
      Post,
      Organization,
      Subscription,
      BillingProfile,
      StripeEvent,
      Invoice,
    ]),
    AuthModule,
    NotificationsModule,
    BullModule.registerQueue({
      name: QUEUE_INVOICE_ISSUE,
      defaultJobOptions: INVOICE_ISSUE_JOB_OPTIONS,
    }),
  ],
  controllers: [BillingController, StripeWebhookController],
  providers: [
    BillingService,
    BillingProfileService,
    InvoiceService,
    BillingCheckoutService,
    StripeService,
    StripeWebhookHandlers,
    BillingoService,
    InvoiceIssuerService,
    InvoiceIssueWorker,
  ],
  exports: [
    BillingService,
    BillingProfileService,
    InvoiceService,
    BillingCheckoutService,
    StripeService,
    BillingoService,
    InvoiceIssuerService,
    SequelizeModule,
  ],
})
export class BillingModule {}
