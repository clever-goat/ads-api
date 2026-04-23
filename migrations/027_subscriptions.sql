-- Subscriptions, billing profiles, Stripe webhook idempotency, invoices
-- See: docs/manual/subscriptions.md

-- ── subscriptions ──────────────────────────────────────────────
-- Mirror of Stripe subscription state. Stripe is source of truth;
-- this table is kept in sync via webhooks for fast tier lookups.
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  -- Stripe identifiers
  stripe_customer_id VARCHAR(255) NOT NULL,
  stripe_subscription_id VARCHAR(255),
  stripe_price_id VARCHAR(255),

  -- Business state
  tier VARCHAR(20) NOT NULL DEFAULT 'free',
  billing_interval VARCHAR(10),                  -- 'month' | 'year'
  status VARCHAR(20) NOT NULL DEFAULT 'active',  -- trialing|active|past_due|canceled|incomplete|unpaid

  -- Lifecycle
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  canceled_at TIMESTAMPTZ,
  trial_end TIMESTAMPTZ,

  -- Pending downgrade (end-of-period)
  pending_tier VARCHAR(20),
  pending_price_id VARCHAR(255),
  pending_change_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_subscriptions_organization_id ON subscriptions(organization_id);
CREATE INDEX idx_subscriptions_stripe_customer_id ON subscriptions(stripe_customer_id);
CREATE UNIQUE INDEX idx_subscriptions_stripe_subscription_id
  ON subscriptions(stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

-- ── billing_profiles ───────────────────────────────────────────
-- Required for NAV-compliant invoices via Számlázz.hu.
-- Stripe customer name/email is not enough for Hungarian e-számla.
CREATE TABLE IF NOT EXISTS billing_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,

  legal_name VARCHAR(255) NOT NULL,
  tax_number VARCHAR(50),                  -- HU adószám (e.g. "12345678-1-42")
  eu_vat_number VARCHAR(50),               -- EU VAT (foreign companies)
  is_company BOOLEAN NOT NULL DEFAULT false,

  country VARCHAR(2) NOT NULL DEFAULT 'HU', -- ISO-2
  postal_code VARCHAR(20) NOT NULL,
  city VARCHAR(100) NOT NULL,
  address_line VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,             -- invoice email (may differ from user)

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── stripe_events ──────────────────────────────────────────────
-- Webhook idempotency. Stripe occasionally re-delivers events.
CREATE TABLE IF NOT EXISTS stripe_events (
  id VARCHAR(255) PRIMARY KEY,             -- Stripe event.id (evt_xxx)
  type VARCHAR(100) NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_stripe_events_type ON stripe_events(type);

-- ── invoices ──────────────────────────────────────────────────
-- Mirror of Számlázz.hu invoices, linked to Stripe payments.
CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  stripe_invoice_id VARCHAR(255) NOT NULL UNIQUE,
  szamlazz_invoice_id VARCHAR(255),
  szamlazz_invoice_number VARCHAR(50),     -- e.g. 'GP-2026/00042'

  amount_total INTEGER NOT NULL,           -- in smallest currency unit (HUF: forint)
  currency VARCHAR(10) NOT NULL DEFAULT 'huf',
  status VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending|paid|failed|voided

  invoice_pdf_url TEXT,                    -- Számlázz.hu PDF link
  issued_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_invoices_organization_id ON invoices(organization_id);
CREATE INDEX idx_invoices_status ON invoices(status);
