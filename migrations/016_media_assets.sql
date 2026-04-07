-- Media assets: images (AI generated or uploaded) for posts
-- Stored in Supabase Storage, metadata tracked here

CREATE TABLE IF NOT EXISTS media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  filename VARCHAR(500),
  mime_type VARCHAR(100) NOT NULL DEFAULT 'image/png',
  size_bytes INTEGER,
  source VARCHAR(20) NOT NULL DEFAULT 'uploaded',  -- 'ai_generated', 'uploaded'
  metadata JSONB DEFAULT '{}',  -- AI: prompt, model; Upload: original filename
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_media_assets_group ON media_assets(group_id, created_at DESC);

-- Add media_asset_id to posts
ALTER TABLE posts ADD COLUMN IF NOT EXISTS media_asset_id UUID REFERENCES media_assets(id) ON DELETE SET NULL;
