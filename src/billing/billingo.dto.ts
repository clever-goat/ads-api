/**
 * TypeScript types for the Billingo API v3.
 *
 * Manually maintained — only the fields we actually use are typed.
 * Source of truth: SwaggerHub (Billingo/Billingo/3.0.14).
 *
 * If we expand to more endpoints later, consider switching to a generated
 * client (`openapi-typescript` from the published spec).
 */

// ── Partner ─────────────────────────────────────────────────────

/**
 * Billingo `tax_type` enum. We only use a subset:
 * - `domestic_company`: HU cég / Bt. / Kft. (has tax number)
 * - `private_person`: HU magánszemély (no tax number)
 * - `foreign_company`: külföldi cég (Phase E)
 * - `other`: fallback
 */
export type BillingoTaxType =
  | 'personal'
  | 'private_person'
  | 'small_taxpayer'
  | 'farm_entrepreneur'
  | 'sole_trader'
  | 'domestic_company'
  | 'foreign_company'
  | 'budget_organization'
  | 'civil_association'
  | 'other';

export interface BillingoAddress {
  /** ISO-2 country code, e.g. 'HU'. */
  country_code: string;
  post_code: string;
  city: string;
  /** Street address line. */
  address: string;
}

export interface BillingoCreatePartnerRequest {
  /** Legal name (cégnév vagy magánszemély név). */
  name: string;
  address: BillingoAddress;
  /** HU adószám (`xxxxxxxx-x-xx`) or EU VAT id. Optional for private persons. */
  taxcode?: string;
  /** Tax classification — controls VAT treatment. */
  tax_type?: BillingoTaxType;
  /** Recipient emails for invoice delivery. */
  emails?: string[];
  phone?: string;
  iban?: string;
  swift?: string;
  account_number?: string;
}

export interface BillingoPartner {
  id: number;
  name: string;
  address: BillingoAddress;
  taxcode?: string | null;
  tax_type?: BillingoTaxType | null;
  emails?: string[] | null;
}

// ── Document (Invoice) ──────────────────────────────────────────

export type BillingoDocumentType = 'advance' | 'draft' | 'invoice' | 'proforma';

export type BillingoLanguage = 'de' | 'en' | 'fr' | 'hr' | 'hu' | 'it' | 'ro' | 'sk' | 'us';

export type BillingoCurrency = 'HUF' | 'EUR' | 'USD' | 'GBP' | 'CHF' | 'PLN' | 'CZK' | 'RON';

export type BillingoPaymentMethod =
  | 'cash'
  | 'wire_transfer'
  | 'online_bankcard'
  | 'bankcard'
  | 'paypal'
  | 'paypal_utolag'
  | 'barion'
  | 'aruhitel'
  | 'cash_on_delivery'
  | 'valto'
  | 'transfer_wise'
  | 'other';

/**
 * VAT enum. HU 27% is `'27%'`. AAM = reverse charge (EU B2B export).
 * Goat Pilot MVP uses `'27%'` for all HU billing.
 */
export type BillingoVat = '0%' | '5%' | '18%' | '27%' | 'AAM' | 'EU' | 'TAM' | 'MAA';

export type BillingoUnitPriceType = 'net' | 'gross';

export interface BillingoDocumentItem {
  /** Inline item: free-text product name. */
  name: string;
  /** Floating point quantity. */
  quantity: number;
  /** Unit label, e.g. 'db', 'hó', 'óra'. */
  unit: string;
  /** Unit price (interpretation depends on `unit_price_type`). */
  unit_price: number;
  unit_price_type: BillingoUnitPriceType;
  vat: BillingoVat;
  comment?: string;
}

export interface BillingoCreateDocumentRequest {
  partner_id: number;
  block_id: number;
  type: BillingoDocumentType;
  /** ISO date (YYYY-MM-DD). */
  fulfillment_date: string;
  /** ISO date (YYYY-MM-DD). */
  due_date: string;
  payment_method: BillingoPaymentMethod;
  language: BillingoLanguage;
  currency: BillingoCurrency;
  /** True for NAV-compliant electronic invoice (HU requirement). */
  electronic?: boolean;
  /** True if the customer has already paid (Stripe charge succeeded). */
  paid?: boolean;
  /** Internal reference id (e.g. our local invoice id). */
  vendor_id?: string;
  items: BillingoDocumentItem[];
  comment?: string;
}

export interface BillingoDocument {
  id: number;
  /** Number assigned from the block (e.g. 'GP-2026/00042'). */
  invoice_number: string;
  /** Status — Billingo lifecycle, not the same as our local InvoiceStatus. */
  status?: string;
  /** Partner id used. */
  partner_id?: number;
  /** ISO date strings. */
  invoice_date?: string;
  fulfillment_date?: string;
  due_date?: string;
  /** Direct PDF URL if returned (sometimes empty — fall back to /download). */
  invoice_url?: string | null;
}

// ── Errors ──────────────────────────────────────────────────────

/**
 * Shape of a typical Billingo error response body.
 * The API returns 4xx with a JSON body containing `error` (string) and
 * sometimes a `validation` map.
 */
export interface BillingoErrorBody {
  error?: string;
  message?: string;
  validation?: Record<string, string[]>;
}
