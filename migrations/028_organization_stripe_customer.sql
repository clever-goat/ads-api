-- Track Stripe customer ID per organization so we can create a customer
-- before the first subscription exists (e.g. on initial upgrade flow).
ALTER TABLE organizations
  ADD COLUMN stripe_customer_id VARCHAR(255);

CREATE UNIQUE INDEX idx_organizations_stripe_customer_id
  ON organizations(stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;
