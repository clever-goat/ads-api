import {
  stripeAmountToMajorUnit,
  majorUnitToStripeAmount,
} from '../../../src/billing/stripe-currency-units';

describe('stripe-currency-units', () => {
  describe('stripeAmountToMajorUnit', () => {
    it('divides by 100 for standard 2-decimal currencies', () => {
      expect(stripeAmountToMajorUnit(1500, 'usd')).toBe(15);
      expect(stripeAmountToMajorUnit(2399, 'eur')).toBe(24); // rounded
      expect(stripeAmountToMajorUnit(99, 'gbp')).toBe(1);
    });

    it('divides HUF by 100 (Stripe "special-handling" rule)', () => {
      // 8 990 Ft on the invoice is sent to Stripe as 899000.
      expect(stripeAmountToMajorUnit(899000, 'huf')).toBe(8990);
      expect(stripeAmountToMajorUnit(299000, 'HUF')).toBe(2990);
    });

    it('returns zero-decimal currency amounts untouched (JPY, KRW, VND, …)', () => {
      expect(stripeAmountToMajorUnit(8990, 'jpy')).toBe(8990);
      expect(stripeAmountToMajorUnit(10000, 'KRW')).toBe(10000);
      expect(stripeAmountToMajorUnit(1, 'vnd')).toBe(1);
    });

    it('is case-insensitive on the currency code', () => {
      expect(stripeAmountToMajorUnit(1500, 'Usd')).toBe(15);
      expect(stripeAmountToMajorUnit(1500, 'JPY')).toBe(1500);
    });

    it('rounds on non-integer division (defensive — callers send integers)', () => {
      expect(stripeAmountToMajorUnit(1550, 'usd')).toBe(16); // 15.5 → 16
    });
  });

  describe('majorUnitToStripeAmount', () => {
    it('multiplies by 100 for standard currencies', () => {
      expect(majorUnitToStripeAmount(15, 'usd')).toBe(1500);
      expect(majorUnitToStripeAmount(8990, 'huf')).toBe(899000);
    });

    it('leaves zero-decimal currency amounts as-is', () => {
      expect(majorUnitToStripeAmount(8990, 'jpy')).toBe(8990);
    });

    it('rounds on fractional major amounts', () => {
      // Treat 15.495 → 1550 (round-half-away-from-zero on the product)
      expect(majorUnitToStripeAmount(15.495, 'usd')).toBe(1550);
    });
  });

  describe('round-trip', () => {
    // Only round-trip exact-division values — the helpers round on the major-unit
    // conversion, so 23.99 → 24 → 2400 is a lossy but documented path.
    it.each([
      ['usd', 1500],
      ['eur', 2400],
      ['huf', 899000],
      ['jpy', 8990],
      ['krw', 10000],
    ])('round-trip preserves the Stripe amount for %s', (currency, amount) => {
      const major = stripeAmountToMajorUnit(amount, currency);
      expect(majorUnitToStripeAmount(major, currency)).toBe(amount);
    });
  });
});
