import { Test } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { ConfigService } from '@nestjs/config';
import { BillingCheckoutService } from '../../../src/billing/billing-checkout.service';
import { Group } from '../../../src/groups/group.model';
import { Organization } from '../../../src/organizations/organization.model';
import { Subscription, SubscriptionStatus } from '../../../src/billing/subscription.model';
import { BillingProfile } from '../../../src/billing/billing-profile.model';
import { StripeService } from '../../../src/billing/stripe.service';

describe('BillingCheckoutService', () => {
  let service: BillingCheckoutService;

  const mockGroupModel = { findByPk: jest.fn() };
  const mockOrgModel = { findByPk: jest.fn() };
  const mockSubModel = { findOne: jest.fn() };
  const mockProfileModel = { findOne: jest.fn() };
  const mockStripeService = {
    createCustomer: jest.fn(),
    createCheckoutSession: jest.fn(),
    createPortalSession: jest.fn(),
    getPriceId: jest.fn(),
  };
  const mockConfig = {
    get: jest.fn((key: string) => {
      if (key === 'BILLING_SUCCESS_URL') return 'http://localhost:3000/settings/billing?upgrade=success';
      if (key === 'BILLING_CANCEL_URL') return 'http://localhost:3000/settings/billing?upgrade=canceled';
      return undefined;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockGroupModel.findByPk.mockResolvedValue({ id: 'grp-1', organizationId: 'org-1' });
    mockOrgModel.findByPk.mockResolvedValue(null);
    mockSubModel.findOne.mockResolvedValue(null);
    mockProfileModel.findOne.mockResolvedValue(null);

    const module = await Test.createTestingModule({
      providers: [
        BillingCheckoutService,
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: getModelToken(Organization), useValue: mockOrgModel },
        { provide: getModelToken(Subscription), useValue: mockSubModel },
        { provide: getModelToken(BillingProfile), useValue: mockProfileModel },
        { provide: StripeService, useValue: mockStripeService },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get(BillingCheckoutService);
  });

  describe('ensureStripeCustomer', () => {
    it('creates a new customer when org has none', async () => {
      const update = jest.fn().mockResolvedValue(undefined);
      mockOrgModel.findByPk.mockResolvedValue({
        id: 'org-1', name: 'CleverGoat', stripeCustomerId: null, update,
      });
      mockStripeService.createCustomer.mockResolvedValue({ id: 'cus_new_1' });

      const result = await service.ensureStripeCustomer('org-1');

      expect(result).toBe('cus_new_1');
      expect(mockStripeService.createCustomer).toHaveBeenCalledWith(expect.objectContaining({
        organizationId: 'org-1',
        name: 'CleverGoat',
      }));
      expect(update).toHaveBeenCalledWith({ stripeCustomerId: 'cus_new_1' });
    });

    it('uses billing profile email and name when present', async () => {
      mockOrgModel.findByPk.mockResolvedValue({
        id: 'org-1', name: 'CleverGoat', stripeCustomerId: null,
        update: jest.fn(),
      });
      mockProfileModel.findOne.mockResolvedValue({
        legalName: 'CleverGoat Kft.',
        email: 'billing@clevergoat.hu',
      });
      mockStripeService.createCustomer.mockResolvedValue({ id: 'cus_new_2' });

      await service.ensureStripeCustomer('org-1');

      expect(mockStripeService.createCustomer).toHaveBeenCalledWith({
        organizationId: 'org-1',
        email: 'billing@clevergoat.hu',
        name: 'CleverGoat Kft.',
      });
    });

    it('returns existing customer ID without creating a new one', async () => {
      mockOrgModel.findByPk.mockResolvedValue({
        id: 'org-1', stripeCustomerId: 'cus_existing',
      });

      const result = await service.ensureStripeCustomer('org-1');

      expect(result).toBe('cus_existing');
      expect(mockStripeService.createCustomer).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when org missing', async () => {
      mockOrgModel.findByPk.mockResolvedValue(null);
      await expect(service.ensureStripeCustomer('org-x')).rejects.toThrow(NotFoundException);
    });
  });

  describe('createCheckoutSession', () => {
    beforeEach(() => {
      mockOrgModel.findByPk.mockResolvedValue({
        id: 'org-1', stripeCustomerId: 'cus_existing',
      });
      // A billing profile must exist — the service throws BILLING_PROFILE_REQUIRED otherwise
      mockProfileModel.findOne.mockResolvedValue({
        id: 'bp-1',
        organizationId: 'org-1',
        legalName: 'Test Kft.',
        email: 'test@example.com',
      });
      mockStripeService.getPriceId.mockReturnValue('price_pro_monthly');
      mockStripeService.createCheckoutSession.mockResolvedValue({
        url: 'https://checkout.stripe.com/test_session',
      });
    });

    it('creates a checkout session with the resolved price', async () => {
      const result = await service.createCheckoutSession({
        groupId: 'grp-1',
        tier: 'pro',
        billingInterval: 'month',
      });

      expect(result.url).toBe('https://checkout.stripe.com/test_session');
      expect(mockStripeService.getPriceId).toHaveBeenCalledWith('pro', 'month');
      expect(mockStripeService.createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({
        customerId: 'cus_existing',
        priceId: 'price_pro_monthly',
      }));
    });

    it('uses default success/cancel URLs from config', async () => {
      await service.createCheckoutSession({
        groupId: 'grp-1', tier: 'pro', billingInterval: 'month',
      });

      const call = mockStripeService.createCheckoutSession.mock.calls[0][0];
      expect(call.successUrl).toBe('http://localhost:3000/settings/billing?upgrade=success');
      expect(call.cancelUrl).toBe('http://localhost:3000/settings/billing?upgrade=canceled');
    });

    it('honors custom success/cancel URLs from DTO', async () => {
      await service.createCheckoutSession({
        groupId: 'grp-1', tier: 'pro', billingInterval: 'month',
        successUrl: 'https://example.com/ok',
        cancelUrl: 'https://example.com/no',
      });

      const call = mockStripeService.createCheckoutSession.mock.calls[0][0];
      expect(call.successUrl).toBe('https://example.com/ok');
      expect(call.cancelUrl).toBe('https://example.com/no');
    });

    it('throws when no Stripe price configured for the tier/interval', async () => {
      mockStripeService.getPriceId.mockReturnValue(null);

      await expect(service.createCheckoutSession({
        groupId: 'grp-1', tier: 'pro', billingInterval: 'year',
      })).rejects.toThrow(BadRequestException);
    });
  });

  describe('createPortalSession', () => {
    it('creates a portal session for an org with a Stripe customer', async () => {
      mockOrgModel.findByPk.mockResolvedValue({
        id: 'org-1', stripeCustomerId: 'cus_existing',
      });
      mockStripeService.createPortalSession.mockResolvedValue({
        url: 'https://billing.stripe.com/session_xyz',
      });

      const result = await service.createPortalSession({ groupId: 'grp-1' });

      expect(result.url).toBe('https://billing.stripe.com/session_xyz');
      expect(mockStripeService.createPortalSession).toHaveBeenCalledWith(expect.objectContaining({
        customerId: 'cus_existing',
      }));
    });

    it('throws when no Stripe customer exists', async () => {
      mockOrgModel.findByPk.mockResolvedValue({ id: 'org-1', stripeCustomerId: null });

      await expect(service.createPortalSession({ groupId: 'grp-1' }))
        .rejects.toThrow(BadRequestException);
    });
  });

  describe('getSubscriptionState', () => {
    it('returns synthetic free state when no sub exists', async () => {
      const result = await service.getSubscriptionState('grp-1');

      expect(result.tier).toBe('free');
      expect(result.cancelAtPeriodEnd).toBe(false);
      expect(result.pendingTier).toBeNull();
    });

    it('returns the latest subscription state', async () => {
      mockSubModel.findOne.mockResolvedValue({
        tier: 'pro',
        billingInterval: 'month',
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: new Date('2026-05-01'),
        cancelAtPeriodEnd: true,
        trialEnd: null,
        pendingTier: null,
        pendingChangeAt: null,
      });

      const result = await service.getSubscriptionState('grp-1');

      expect(result.tier).toBe('pro');
      expect(result.cancelAtPeriodEnd).toBe(true);
      expect(result.currentPeriodEnd).toEqual(new Date('2026-05-01'));
    });
  });
});
