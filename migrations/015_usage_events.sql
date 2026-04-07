-- Usage events: tamper-proof log of all AI generations and publish actions
-- Post deletion does NOT affect these records

CREATE TABLE IF NOT EXISTS usage_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  event_type VARCHAR(30) NOT NULL,  -- 'generation', 'chat_iteration', 'publish'
  post_id UUID REFERENCES posts(id) ON DELETE SET NULL,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_usage_events_group_created ON usage_events(group_id, created_at);
CREATE INDEX idx_usage_events_group_type_created ON usage_events(group_id, event_type, created_at);
CREATE INDEX idx_usage_events_user_created ON usage_events(user_id, created_at);
