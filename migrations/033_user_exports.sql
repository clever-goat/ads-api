-- GDPR 20. cikk adathordozhatóság — user data export as a queued job.
--
-- Flow: POST /users/me/exports creates a row (status=pending), a BullMQ job
-- picks it up, generates the JSON bundle, uploads to Supabase Storage
-- ('user-exports' private bucket), sets status=ready and expires_at to +30d.
-- A retention cron removes the file + row on expiry.
--
-- See: docs/manual/gdpr.md

CREATE TABLE IF NOT EXISTS user_exports (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL,
  status         VARCHAR(20) NOT NULL DEFAULT 'pending',
                 -- pending | processing | ready | failed | expired
  storage_path   TEXT,                 -- "user-exports/<userId>/<id>.json"
  file_size      BIGINT,
  requested_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at   TIMESTAMPTZ,
  expires_at     TIMESTAMPTZ,          -- set to completed_at + 30 days
  error          TEXT
);

CREATE INDEX IF NOT EXISTS user_exports_user_idx
  ON user_exports (user_id, requested_at DESC);

CREATE INDEX IF NOT EXISTS user_exports_expiring_idx
  ON user_exports (expires_at)
  WHERE status = 'ready';
