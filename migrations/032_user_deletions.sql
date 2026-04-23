-- User self-deletion (GDPR 17. cikk "jog a törléshez").
-- When a user requests deletion we insert a row here and set their
-- `requested_at`. A worker cron hard-deletes after a 30-day grace period,
-- anonymizing data that must survive (e.g. invoices — Szt. 169. § / 8 years).
--
-- See: docs/manual/gdpr.md

CREATE TABLE IF NOT EXISTS user_deletions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL UNIQUE,
  email          VARCHAR(255),                 -- snapshot for support/audit
  requested_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  anonymized_at  TIMESTAMPTZ,                  -- set when cron finishes hard-delete
  reason         TEXT
);

CREATE INDEX IF NOT EXISTS user_deletions_pending_idx
  ON user_deletions (requested_at)
  WHERE anonymized_at IS NULL;
