/**
 * Helpers for converting between Stripe's "smallest currency unit" and the
 * actual major unit the user (and our invoice provider) expects.
 *
 * Stripe API contract: all amounts are in the smallest unit of the currency.
 * For most currencies (USD, EUR, GBP, …) that's cents — divide by 100.
 *
 * **Special cases (zero-decimal currencies)** — JPY, KRW, etc. — are
 * presented and stored as whole units; no conversion needed.
 *
 * **Special-handling currencies** — HUF, ISK, TWD — are *displayed* as
 * zero-decimal in the Stripe Dashboard ("8 990 Ft") but the API still
 * REQUIRES amounts in 1/100 precision, AND those amounts must be a
 * multiple of 100. So charging 8990 HUF means sending `899000` to Stripe,
 * and getting `899000` back in webhook events. To convert back to the
 * actual HUF amount we divide by 100 — same as standard 2-decimal currencies.
 *
 * Source of truth: https://docs.stripe.com/currencies#special-cases
 *
 * Bug history (2026-04-08): we used to pass `stripe.amount_paid` directly
 * to Billingo as `unit_price`, which caused HU subscriptions to be billed
 * 100× too much (8990 HUF → 899 000 HUF on the invoice). This helper is
 * the canonical conversion point — always use it before sending money to
 * any external system that expects major-unit amounts.
 */

/**
 * Currencies where Stripe stores amounts in WHOLE major units (no division needed).
 * Source: https://docs.stripe.com/currencies#zero-decimal
 */
const STRIPE_ZERO_DECIMAL_CURRENCIES = new Set<string>([
  'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG',
  'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);

/**
 * Convert a Stripe amount (in smallest unit) to the major currency unit.
 *
 *   stripeAmountToMajorUnit(899000, 'huf') === 8990  // Special-handling: divide by 100
 *   stripeAmountToMajorUnit(8990, 'jpy')   === 8990  // Zero-decimal: no conversion
 *   stripeAmountToMajorUnit(1500, 'usd')   === 15    // Standard: divide by 100
 *
 * Note for HUF/ISK/TWD: per Stripe's "special-handling" rule the smallest-unit
 * value is always a multiple of 100, so the result is always an integer.
 */
export function stripeAmountToMajorUnit(amount: number, currency: string): number {
  const code = currency.toUpperCase();
  if (STRIPE_ZERO_DECIMAL_CURRENCIES.has(code)) return amount;
  return Math.round(amount / 100);
}

/**
 * Inverse helper — present here for completeness if we ever need to
 * convert in the other direction (e.g. when creating Stripe prices from
 * a major-unit amount in code).
 */
export function majorUnitToStripeAmount(majorAmount: number, currency: string): number {
  const code = currency.toUpperCase();
  if (STRIPE_ZERO_DECIMAL_CURRENCIES.has(code)) return Math.round(majorAmount);
  return Math.round(majorAmount * 100);
}
