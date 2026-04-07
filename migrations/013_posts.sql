-- Posts: platformra célzott tartalom, állapotgéppel vezérelt

CREATE TABLE IF NOT EXISTS posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  content_plan_id UUID NOT NULL REFERENCES content_plans(id),
  brand_identity_id UUID NOT NULL REFERENCES brand_identities(id),
  source VARCHAR(20) NOT NULL DEFAULT 'content_plan' CHECK (source IN ('content_plan', 'autopilot', 'manual')),
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'needs_review', 'approved', 'scheduled', 'published', 'failed', 'canceled')),
  content_text TEXT,
  title VARCHAR(500),
  platform VARCHAR(20) NOT NULL CHECK (platform IN ('facebook', 'instagram', 'linkedin', 'x', 'tiktok', 'threads', 'pinterest', 'youtube', 'other')),
  language VARCHAR(10),
  scheduled_for TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  generated_at TIMESTAMPTZ,
  created_by UUID,
  chat_history JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_posts_group_status ON posts(group_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_created_by_date ON posts(created_by, created_at) WHERE source IN ('content_plan', 'autopilot');
CREATE INDEX IF NOT EXISTS idx_posts_scheduled ON posts(status, scheduled_for) WHERE status = 'scheduled';

-- Post Revisions: audit trail

CREATE TABLE IF NOT EXISTS post_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  change_type VARCHAR(20) NOT NULL CHECK (change_type IN ('generated', 'user_edit', 'regenerated', 'auto_fix', 'approval_event')),
  diff JSONB,
  snapshot JSONB,
  editor_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_post_revisions_post ON post_revisions(post_id, created_at DESC);
