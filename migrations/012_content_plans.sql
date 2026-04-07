-- Content Plans: poszt "recept" — szabályok és beállítások

CREATE TABLE IF NOT EXISTS content_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  brand_identity_id UUID NOT NULL REFERENCES brand_identities(id),
  name VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  channel_targets JSONB NOT NULL DEFAULT '[]',
  publish_mode VARCHAR(20) NOT NULL DEFAULT 'manual' CHECK (publish_mode IN ('manual', 'autopilot')),
  cadence JSONB,
  rules JSONB,
  autopilot_config JSONB,
  internal BOOLEAN NOT NULL DEFAULT false,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_plans_group ON content_plans(group_id);
CREATE INDEX IF NOT EXISTS idx_content_plans_brand_identity ON content_plans(brand_identity_id);
