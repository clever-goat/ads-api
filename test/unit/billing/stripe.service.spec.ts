import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StripeService } from '../../../src/billing/stripe.service';

describe('StripeService', () => {
  let service: StripeService;
  const configValues: Record<string, string | undefined> = {};

  beforeEach(async () => {
    // Reset config
    Object.keys(configValues).forEach((k) => delete configValues[k]);

    // Default config: Stripe key + price IDs
    configValues['STRIPE_SECRET_KEY'] = 'sk_test_fake_key';
    configValues['STRIPE_PRICE_STARTER_MONTHLY'] = 'price_starter_monthly';
    configValues['STRIPE_PRICE_STARTER_YEARLY'] = 'price_starter_yearly';
    configValues['STRIPE_PRICE_PRO_MONTHLY'] = 'price_pro_monthly';
    configValues['STRIPE_PRICE_PRO_YEARLY'] = 'price_pro_yearly';
    configValues['STRIPE_PRICE_AGENCY_MONTHLY'] = 'price_agency_monthly';
    configValues['STRIPE_PRICE_AGENCY_YEARLY'] = 'price_agency_yearly';

    const module = await Test.createTestingModule({
      providers: [
        StripeService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => configValues[key],
          },
        },
      ],
    }).compile();

    service = module.get(StripeService);
  });

  // ── isConfigured ──

  describe('isConfigured', () => {
    it('returns true when STRIPE_SECRET_KEY is set', () => {
      expect(service.isConfigured()).toBe(true);
    });

    it('returns false when STRIPE_SECRET_KEY is missing', () => {
      delete configValues['STRIPE_SECRET_KEY'];
      expect(service.isConfigured()).toBe(false);
    });
  });

  // ── client ──

  describe('client', () => {
    it('throws when STRIPE_SECRET_KEY is missing', () => {
      delete configValues['STRIPE_SECRET_KEY'];
      expect(() => service.client).toThrow(BadRequestException);
    });
  });

  // ── getPriceId ──

  describe('getPriceId', () => {
    it('returns price ID for starter/month', () => {
      expect(service.getPriceId('starter', 'month')).toBe('price_starter_monthly');
    });

    it('returns price ID for pro/year', () => {
      expect(service.getPriceId('pro', 'year')).toBe('price_pro_yearly');
    });

    it('returns price ID for agency/month', () => {
      expect(service.getPriceId('agency', 'month')).toBe('price_agency_monthly');
    });

    it('returns null for free tier', () => {
      expect(service.getPriceId('free', 'month')).toBeNull();
    });

    it('returns null when env var not configured', () => {
      delete configValues['STRIPE_PRICE_PRO_MONTHLY'];
      expect(service.getPriceId('pro', 'month')).toBeNull();
    });
  });

  // ── resolvePriceId ──

  describe('resolvePriceId', () => {
    it('resolves a known price ID to tier + interval', () => {
      expect(service.resolvePriceId('price_pro_monthly')).toEqual({
        tier: 'pro',
        interval: 'month',
      });
    });

    it('resolves yearly price', () => {
      expect(service.resolvePriceId('price_agency_yearly')).toEqual({
        tier: 'agency',
        interval: 'year',
      });
    });

    it('returns null for unknown price ID', () => {
      expect(service.resolvePriceId('price_unknown')).toBeNull();
    });

    it('returns null for null/undefined', () => {
      expect(service.resolvePriceId(null)).toBeNull();
      expect(service.resolvePriceId(undefined)).toBeNull();
    });
  });

  // ── constructWebhookEvent ──

  describe('constructWebhookEvent', () => {
    it('throws when STRIPE_WEBHOOK_SECRET is not configured', () => {
      expect(() =>
        service.constructWebhookEvent('body', 'sig'),
      ).toThrow(BadRequestException);
    });
  });
});
