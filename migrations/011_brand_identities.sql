-- Brand Identities: a brand teljes profilja, ebből generál az AI

CREATE TABLE IF NOT EXISTS brand_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('active', 'draft', 'archived')),
  version INTEGER NOT NULL DEFAULT 1,
  is_default BOOLEAN NOT NULL DEFAULT false,
  one_liner TEXT,
  config JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_brand_identities_group ON brand_identities(group_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_brand_identity_default ON brand_identities(group_id) WHERE is_default = true;

-- Brand Identity Scores: kitöltöttség/erősség mérése

CREATE TABLE IF NOT EXISTS brand_identity_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_identity_id UUID NOT NULL UNIQUE REFERENCES brand_identities(id) ON DELETE CASCADE,
  overall_score SMALLINT NOT NULL DEFAULT 0,
  breakdown JSONB NOT NULL DEFAULT '{}',
  tips JSONB NOT NULL DEFAULT '[]',
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
