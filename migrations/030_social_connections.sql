-- Social Connections — OAuth-linked platform accounts for publishing.
-- See: docs/manual/social-connections.md
--
-- Tokens (access_token, refresh_token) are stored encrypted at the application
-- layer (AES-256-GCM via EncryptionService). The database only sees ciphertext.

CREATE TABLE IF NOT EXISTS social_connections (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id        UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  platform        VARCHAR(20)  NOT NULL,        -- facebook, linkedin, …
  status          VARCHAR(20)  NOT NULL DEFAULT 'disconnected',
                                                 -- connected | expired | disconnected | error
  external_account_id   VARCHAR(255) NOT NULL,   -- platform-specific account/page id
  external_account_name VARCHAR(255),            -- display name (e.g. "CleverGoat")
  access_token    TEXT,                          -- AES-256-GCM encrypted
  refresh_token   TEXT,                          -- AES-256-GCM encrypted
  token_expires_at TIMESTAMPTZ,
  scopes          JSONB,                         -- granted OAuth scopes
  last_health_check TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One platform account can only be connected once per group.
CREATE UNIQUE INDEX IF NOT EXISTS idx_sc_group_platform_account
  ON social_connections(group_id, platform, external_account_id);

-- Fast lookup by group.
CREATE INDEX IF NOT EXISTS idx_sc_group_id
  ON social_connections(group_id);
