import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { getQueueToken } from '@nestjs/bullmq';
import { StripeWebhookHandlers } from '../../../src/billing/stripe-webhook.handlers';
import { Subscription, SubscriptionStatus } from '../../../src/billing/subscription.model';
import { Invoice, InvoiceStatus } from '../../../src/billing/invoice.model';
import { StripeEvent } from '../../../src/billing/stripe-event.model';
import { StripeService } from '../../../src/billing/stripe.service';
import { Organization } from '../../../src/organizations/organization.model';
import { QUEUE_INVOICE_ISSUE } from '../../../src/billing/billing.queues';

describe('StripeWebhookHandlers', () => {
  let handlers: StripeWebhookHandlers;

  const mockSubscriptionModel = {
    findOne: jest.fn(),
    findByPk: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const mockInvoiceModel = {
    findOne: jest.fn(),
    create: jest.fn(),
  };
  const mockStripeEventModel = {
    findByPk: jest.fn(),
    create: jest.fn(),
  };
  const mockOrganizationModel = {
    findOne: jest.fn(),
  };
  const mockInvoiceIssueQueue = {
    add: jest.fn(),
  };
  const mockStripeService = {
    resolvePriceId: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockStripeEventModel.findByPk.mockResolvedValue(null);
    mockSubscriptionModel.findOne.mockResolvedValue(null);
    mockInvoiceModel.findOne.mockResolvedValue(null);
    mockOrganizationModel.findOne.mockResolvedValue(null);
    mockInvoiceIssueQueue.add.mockResolvedValue(undefined);
    mockStripeService.resolvePriceId.mockReturnValue({ tier: 'pro', interval: 'month' });

    const module = await Test.createTestingModule({
      providers: [
        StripeWebhookHandlers,
        { provide: getModelToken(Subscription), useValue: mockSubscriptionModel },
        { provide: getModelToken(Invoice), useValue: mockInvoiceModel },
        { provide: getModelToken(StripeEvent), useValue: mockStripeEventModel },
        { provide: getModelToken(Organization), useValue: mockOrganizationModel },
        { provide: getQueueToken(QUEUE_INVOICE_ISSUE), useValue: mockInvoiceIssueQueue },
        { provide: StripeService, useValue: mockStripeService },
      ],
    }).compile();

    handlers = module.get(StripeWebhookHandlers);
  });

  // ── Helpers ──

  const fakeEvent = (type: string, object: any) => ({
    id: `evt_${Math.random().toString(36).slice(2, 8)}`,
    type,
    data: { object },
  } as any);

  const fakeStripeSub = (overrides: any = {}) => ({
    id: 'sub_test_1',
    customer: 'cus_test_1',
    status: 'active',
    cancel_at_period_end: false,
    canceled_at: null,
    trial_end: null,
    schedule: null,
    metadata: { organizationId: 'org-1' },
    items: {
      data: [{
        price: { id: 'price_pro_monthly' },
        current_period_start: 1700000000,
        current_period_end: 1702592000,
      }],
    },
    ...overrides,
  });

  describe('idempotency', () => {
    it('skips already-processed events', async () => {
      mockStripeEventModel.findByPk.mockResolvedValue({ id: 'evt_dup' });

      const result = await handlers.handle(fakeEvent('customer.subscription.created', fakeStripeSub()));

      expect(result).toBe(true);
      expect(mockSubscriptionModel.create).not.toHaveBeenCalled();
      expect(mockStripeEventModel.create).not.toHaveBeenCalled();
    });

    it('records the event after successful handling', async () => {
      mockSubscriptionModel.create.mockResolvedValue({ id: 'sub-row-1' });

      await handlers.handle(fakeEvent('customer.subscription.created', fakeStripeSub()));

      expect(mockStripeEventModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.stringMatching(/^evt_/),
          type: 'customer.subscription.created',
        }),
      );
    });
  });

  describe('customer.subscription.created', () => {
    it('creates a new subscription row with mapped fields', async () => {
      mockSubscriptionModel.create.mockResolvedValue({ id: 'sub-row-1' });

      await handlers.handle(fakeEvent('customer.subscription.created', fakeStripeSub()));

      expect(mockSubscriptionModel.create).toHaveBeenCalledWith(expect.objectContaining({
        organizationId: 'org-1',
        stripeCustomerId: 'cus_test_1',
        stripeSubscriptionId: 'sub_test_1',
        stripePriceId: 'price_pro_monthly',
        tier: 'pro',
        billingInterval: 'month',
        status: SubscriptionStatus.ACTIVE,
        cancelAtPeriodEnd: false,
      }));
    });

    it('extracts period dates from the first subscription item', async () => {
      mockSubscriptionModel.create.mockResolvedValue({ id: 'sub-row-1' });

      await handlers.handle(fakeEvent('customer.subscription.created', fakeStripeSub()));

      const call = mockSubscriptionModel.create.mock.calls[0][0];
      expect(call.currentPeriodStart).toEqual(new Date(1700000000 * 1000));
      expect(call.currentPeriodEnd).toEqual(new Date(1702592000 * 1000));
    });

    it('falls back to free tier for unknown price', async () => {
      mockStripeService.resolvePriceId.mockReturnValue(null);
      mockSubscriptionModel.create.mockResolvedValue({ id: 'sub-row-1' });

      await handlers.handle(fakeEvent('customer.subscription.created', fakeStripeSub()));

      const call = mockSubscriptionModel.create.mock.calls[0][0];
      expect(call.tier).toBe('free');
      expect(call.billingInterval).toBeNull();
    });
  });

  describe('customer.subscription.updated', () => {
    it('updates an existing subscription row instead of creating a new one', async () => {
      const update = jest.fn().mockResolvedValue(undefined);
      mockSubscriptionModel.findOne.mockResolvedValue({ id: 'sub-row-1', update });

      await handlers.handle(fakeEvent('customer.subscription.updated', fakeStripeSub({
        cancel_at_period_end: true,
        canceled_at: 1701000000,
      })));

      expect(update).toHaveBeenCalledWith(expect.objectContaining({
        cancelAtPeriodEnd: true,
        canceledAt: new Date(1701000000 * 1000),
      }));
      expect(mockSubscriptionModel.create).not.toHaveBeenCalled();
    });

    it('maps Stripe past_due → SubscriptionStatus.PAST_DUE', async () => {
      mockSubscriptionModel.create.mockResolvedValue({ id: 'sub-row-1' });

      await handlers.handle(fakeEvent('customer.subscription.updated', fakeStripeSub({
        status: 'past_due',
      })));

      const call = mockSubscriptionModel.create.mock.calls[0][0];
      expect(call.status).toBe(SubscriptionStatus.PAST_DUE);
    });
  });

  describe('customer.subscription.deleted', () => {
    it('marks the local subscription as canceled', async () => {
      const update = jest.fn().mockResolvedValue(undefined);
      mockSubscriptionModel.findOne.mockResolvedValue({ id: 'sub-row-1', update });

      await handlers.handle(fakeEvent('customer.subscription.deleted', fakeStripeSub({
        canceled_at: 1701000000,
      })));

      expect(update).toHaveBeenCalledWith(expect.objectContaining({
        status: SubscriptionStatus.CANCELED,
      }));
    });

    it('handles missing local subscription gracefully', async () => {
      mockSubscriptionModel.findOne.mockResolvedValue(null);

      await expect(
        handlers.handle(fakeEvent('customer.subscription.deleted', fakeStripeSub())),
      ).resolves.toBe(true);
    });
  });

  describe('invoice.payment_succeeded', () => {
    // HUF is a Stripe special-handling currency: API uses 1/100 precision with
    // a multiple-of-100 constraint, so 8990 HUF flows through the wire as 899000.
    // The fixture mirrors what Stripe actually sends; the handler is responsible
    // for converting to the major unit before persisting.
    const fakeInvoice = (overrides: any = {}) => ({
      id: 'in_test_1',
      customer: 'cus_test_1',
      amount_paid: 899000,
      amount_due: 899000,
      currency: 'huf',
      created: 1701000000,
      parent: {
        subscription_details: { subscription: 'sub_test_1' },
      },
      ...overrides,
    });

    it('creates an invoice row in PAID status', async () => {
      // Org lookup uses subscription model
      mockSubscriptionModel.findOne.mockResolvedValueOnce({ organizationId: 'org-1' });
      mockInvoiceModel.create.mockResolvedValue({ id: 'inv-1' });

      await handlers.handle(fakeEvent('invoice.payment_succeeded', fakeInvoice()));

      expect(mockInvoiceModel.create).toHaveBeenCalledWith(expect.objectContaining({
        organizationId: 'org-1',
        stripeInvoiceId: 'in_test_1',
        amountTotal: 8990,
        currency: 'huf',
        status: InvoiceStatus.PAID,
      }));
    });

    it('reactivates past_due subscription back to active', async () => {
      mockSubscriptionModel.findOne.mockResolvedValueOnce({ organizationId: 'org-1' });
      mockInvoiceModel.create.mockResolvedValue({ id: 'inv-1' });

      await handlers.handle(fakeEvent('invoice.payment_succeeded', fakeInvoice()));

      expect(mockSubscriptionModel.update).toHaveBeenCalledWith(
        { status: SubscriptionStatus.ACTIVE },
        { where: { stripeSubscriptionId: 'sub_test_1', status: SubscriptionStatus.PAST_DUE } },
      );
    });
  });

  describe('invoice.payment_failed', () => {
    it('flips the subscription to past_due', async () => {
      const stripeInvoice = {
        id: 'in_test_failed',
        customer: 'cus_test_1',
        parent: { subscription_details: { subscription: 'sub_test_1' } },
      };

      await handlers.handle(fakeEvent('invoice.payment_failed', stripeInvoice));

      expect(mockSubscriptionModel.update).toHaveBeenCalledWith(
        { status: SubscriptionStatus.PAST_DUE },
        { where: { stripeSubscriptionId: 'sub_test_1' } },
      );
    });
  });

  describe('unknown event types', () => {
    it('ignores unhandled types but still records them', async () => {
      await handlers.handle(fakeEvent('charge.succeeded', { id: 'ch_1' }));
      expect(mockStripeEventModel.create).toHaveBeenCalled();
      expect(mockSubscriptionModel.create).not.toHaveBeenCalled();
    });
  });

  describe('organizationId resolution', () => {
    it('falls back to the Organization table lookup when metadata.organizationId is absent', async () => {
      const sub = fakeStripeSub({ metadata: {} });
      mockOrganizationModel.findOne.mockResolvedValue({ id: 'org-from-table' });
      mockSubscriptionModel.create.mockResolvedValue({ id: 'x' });

      await handlers.handle(fakeEvent('customer.subscription.created', sub));

      const createCall = mockSubscriptionModel.create.mock.calls[0][0];
      expect(createCall.organizationId).toBe('org-from-table');
    });

    it('falls back further to the Subscription table if Organization lookup fails', async () => {
      const sub = fakeStripeSub({ metadata: {} });
      mockOrganizationModel.findOne.mockResolvedValue(null);
      // First subscription findOne → fallback lookup by stripeCustomerId
      // Second findOne → lookup for existing subscription (for upsert)
      mockSubscriptionModel.findOne
        .mockResolvedValueOnce({ organizationId: 'org-from-sub' })
        .mockResolvedValueOnce(null);
      mockSubscriptionModel.create.mockResolvedValue({ id: 'x' });

      await handlers.handle(fakeEvent('customer.subscription.created', sub));
      const createCall = mockSubscriptionModel.create.mock.calls[0][0];
      expect(createCall.organizationId).toBe('org-from-sub');
    });

    it('throws when organizationId cannot be resolved from any source', async () => {
      const sub = fakeStripeSub({ metadata: {} });
      mockOrganizationModel.findOne.mockResolvedValue(null);
      mockSubscriptionModel.findOne.mockResolvedValue(null);

      await expect(
        handlers.handle(fakeEvent('customer.subscription.created', sub)),
      ).rejects.toThrow(/Cannot resolve organizationId/);
      // Event must NOT be recorded as processed — otherwise Stripe retry would skip.
      expect(mockStripeEventModel.create).not.toHaveBeenCalled();
    });

    it('handles customer field as a Stripe object (not just a string id)', async () => {
      const sub = fakeStripeSub({
        customer: { id: 'cus_object_form' },
        metadata: {},
      });
      mockOrganizationModel.findOne.mockResolvedValue({ id: 'org-x' });
      mockSubscriptionModel.create.mockResolvedValue({ id: 'y' });

      await handlers.handle(fakeEvent('customer.subscription.created', sub));

      const createCall = mockSubscriptionModel.create.mock.calls[0][0];
      expect(createCall.stripeCustomerId).toBe('cus_object_form');
    });
  });

  describe('pending downgrade detection', () => {
    it('sets pendingChangeAt when a SubscriptionSchedule is attached', async () => {
      mockSubscriptionModel.create.mockResolvedValue({ id: 'sub-row-1' });
      const sub = fakeStripeSub({ schedule: 'sched_abc' });

      await handlers.handle(fakeEvent('customer.subscription.updated', sub));

      const call = mockSubscriptionModel.create.mock.calls[0][0];
      expect(call.pendingChangeAt).toEqual(new Date(1702592000 * 1000));
    });

    it('leaves pendingChangeAt null when no schedule is attached', async () => {
      mockSubscriptionModel.create.mockResolvedValue({ id: 'sub-row-1' });

      await handlers.handle(fakeEvent('customer.subscription.updated', fakeStripeSub()));

      const call = mockSubscriptionModel.create.mock.calls[0][0];
      expect(call.pendingChangeAt).toBeNull();
    });
  });

  describe('mapStripeStatus edge cases', () => {
    it.each([
      ['trialing', SubscriptionStatus.TRIALING],
      ['incomplete', SubscriptionStatus.INCOMPLETE],
      ['incomplete_expired', SubscriptionStatus.INCOMPLETE],
      ['unpaid', SubscriptionStatus.UNPAID],
      ['paused', SubscriptionStatus.CANCELED],
      ['some_unknown_future_status', SubscriptionStatus.INCOMPLETE],
    ])('maps Stripe "%s" → %s', async (stripeStatus, expected) => {
      mockSubscriptionModel.create.mockResolvedValue({ id: 'x' });

      await handlers.handle(
        fakeEvent('customer.subscription.updated', fakeStripeSub({ status: stripeStatus })),
      );

      const call = mockSubscriptionModel.create.mock.calls[0][0];
      expect(call.status).toBe(expected);
    });
  });

  describe('invoice.payment_succeeded edge cases', () => {
    const fakeInvoice = (overrides: any = {}) => ({
      id: 'in_test_1',
      customer: 'cus_test_1',
      amount_paid: 899000,
      amount_due: 899000,
      currency: 'huf',
      created: 1701000000,
      parent: { subscription_details: { subscription: 'sub_test_1' } },
      ...overrides,
    });

    it('returns silently when the event has no customer (defensive)', async () => {
      await handlers.handle(
        fakeEvent('invoice.payment_succeeded', fakeInvoice({ customer: null })),
      );
      expect(mockInvoiceModel.create).not.toHaveBeenCalled();
      expect(mockInvoiceIssueQueue.add).not.toHaveBeenCalled();
    });

    it('throws when the event has a customer but no org can be resolved', async () => {
      mockOrganizationModel.findOne.mockResolvedValue(null);
      mockSubscriptionModel.findOne.mockResolvedValue(null);
      await expect(
        handlers.handle(fakeEvent('invoice.payment_succeeded', fakeInvoice())),
      ).rejects.toThrow(/Cannot resolve organizationId/);
    });

    it('updates an existing invoice row instead of creating a duplicate', async () => {
      mockSubscriptionModel.findOne.mockResolvedValueOnce({ organizationId: 'org-1' });
      const update = jest.fn().mockResolvedValue(undefined);
      mockInvoiceModel.findOne.mockResolvedValue({
        id: 'inv-1',
        providerInvoiceId: 'bllg_999', // already issued on Billingo
        update,
      });

      await handlers.handle(fakeEvent('invoice.payment_succeeded', fakeInvoice()));

      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ status: InvoiceStatus.PAID, amountTotal: 8990 }),
      );
      // Already has providerInvoiceId → do NOT re-enqueue (would duplicate the Billingo invoice)
      expect(mockInvoiceIssueQueue.add).not.toHaveBeenCalled();
      expect(mockInvoiceModel.create).not.toHaveBeenCalled();
    });

    it('re-enqueues issuance when an existing invoice still has no providerInvoiceId', async () => {
      mockSubscriptionModel.findOne.mockResolvedValueOnce({ organizationId: 'org-1' });
      const update = jest.fn().mockResolvedValue(undefined);
      mockInvoiceModel.findOne.mockResolvedValue({
        id: 'inv-1',
        providerInvoiceId: null, // first attempt never completed
        update,
      });

      await handlers.handle(fakeEvent('invoice.payment_succeeded', fakeInvoice()));

      expect(mockInvoiceIssueQueue.add).toHaveBeenCalledWith(
        'issue',
        expect.objectContaining({ localInvoiceId: 'inv-1' }),
        expect.objectContaining({ jobId: 'inv-1' }),
      );
    });

    it('swallows a Redis/queue outage — local invoice is persisted regardless', async () => {
      mockSubscriptionModel.findOne.mockResolvedValueOnce({ organizationId: 'org-1' });
      mockInvoiceModel.create.mockResolvedValue({ id: 'inv-1' });
      mockInvoiceIssueQueue.add.mockRejectedValueOnce(new Error('redis down'));

      await expect(
        handlers.handle(fakeEvent('invoice.payment_succeeded', fakeInvoice())),
      ).resolves.toBe(true);
      expect(mockInvoiceModel.create).toHaveBeenCalled(); // row is still persisted
    });

    it('falls back to amount_due when amount_paid is missing', async () => {
      mockSubscriptionModel.findOne.mockResolvedValueOnce({ organizationId: 'org-1' });
      mockInvoiceModel.create.mockResolvedValue({ id: 'inv-1' });

      await handlers.handle(
        fakeEvent('invoice.payment_succeeded', fakeInvoice({ amount_paid: null })),
      );
      const call = mockInvoiceModel.create.mock.calls[0][0];
      expect(call.amountTotal).toBe(8990); // 899000 amount_due / 100 for HUF
    });

    it('returns silently when the invoice has no id (Stripe edge case)', async () => {
      mockSubscriptionModel.findOne.mockResolvedValueOnce({ organizationId: 'org-1' });
      await handlers.handle(
        fakeEvent('invoice.payment_succeeded', fakeInvoice({ id: undefined })),
      );
      expect(mockInvoiceModel.create).not.toHaveBeenCalled();
    });
  });

  describe('invoice.payment_failed edge cases', () => {
    it('is a no-op when no subscription is linked to the invoice', async () => {
      await handlers.handle(
        fakeEvent('invoice.payment_failed', {
          id: 'in_1',
          customer: 'cus_1',
          parent: null, // no subscription link
        }),
      );
      expect(mockSubscriptionModel.update).not.toHaveBeenCalled();
    });

    it('handles subscription field as a Stripe object rather than a string id', async () => {
      await handlers.handle(
        fakeEvent('invoice.payment_failed', {
          id: 'in_1',
          customer: 'cus_1',
          parent: {
            subscription_details: { subscription: { id: 'sub_object_form' } },
          },
        }),
      );
      expect(mockSubscriptionModel.update).toHaveBeenCalledWith(
        { status: SubscriptionStatus.PAST_DUE },
        { where: { stripeSubscriptionId: 'sub_object_form' } },
      );
    });
  });

  describe('invoice.upcoming', () => {
    it('is informational — no DB writes, always records the event', async () => {
      await handlers.handle(
        fakeEvent('invoice.upcoming', {
          customer: 'cus_1',
          amount_due: 8990,
          currency: 'huf',
        }),
      );
      expect(mockInvoiceModel.create).not.toHaveBeenCalled();
      expect(mockSubscriptionModel.update).not.toHaveBeenCalled();
      expect(mockStripeEventModel.create).toHaveBeenCalled();
    });
  });

  describe('checkout.session.completed', () => {
    it('is informational — logs context but does not mutate state', async () => {
      await handlers.handle(
        fakeEvent('checkout.session.completed', {
          id: 'cs_1',
          customer: 'cus_1',
          metadata: { organizationId: 'org-1' },
          client_reference_id: 'ref-abc',
        }),
      );
      expect(mockInvoiceModel.create).not.toHaveBeenCalled();
      expect(mockSubscriptionModel.create).not.toHaveBeenCalled();
    });

    it('handles missing metadata gracefully', async () => {
      await handlers.handle(
        fakeEvent('checkout.session.completed', {
          id: 'cs_2',
          customer: { id: 'cus_obj' }, // object form
          metadata: null,
          client_reference_id: null,
        }),
      );
      expect(mockStripeEventModel.create).toHaveBeenCalled();
    });
  });
});
