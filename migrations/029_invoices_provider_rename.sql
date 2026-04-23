-- Phase B (Billingo integration) preparation: vendor-agnostic invoice columns
-- and a Billingo Partner ID cache on billing_profiles.
--
-- Why rename: the 027 migration used `szamlazz_*` prefixes when Számlázz.hu
-- was the planned provider. On 2026-04-08 we picked Billingo instead. The
-- columns hold the same data (provider invoice id + number + PDF URL), so
-- we just rename them to a vendor-agnostic name to avoid lock-in.

ALTER TABLE invoices
  RENAME COLUMN szamlazz_invoice_id TO provider_invoice_id;

ALTER TABLE invoices
  RENAME COLUMN szamlazz_invoice_number TO provider_invoice_number;

-- Billingo represents the buyer (vevő) as a separate `Partner` entity. We
-- create the Partner once on first invoice and cache its ID here so future
-- invoices for the same org reuse it instead of creating duplicates.
ALTER TABLE billing_profiles
  ADD COLUMN provider_partner_id VARCHAR(255);
