-- Media folders — file-manager-style organization for the media library.
-- Flat (no nesting for MVP). Campaign folders are auto-created and linked
-- via content_plan_id.

-- ── media_folders table ────────────────────────────────────
CREATE TABLE IF NOT EXISTS media_folders (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id        UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name            VARCHAR(255) NOT NULL,
  content_plan_id UUID REFERENCES content_plans(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One folder name per group (no duplicates)
CREATE UNIQUE INDEX IF NOT EXISTS idx_mf_group_name
  ON media_folders(group_id, name);

CREATE INDEX IF NOT EXISTS idx_mf_group_id
  ON media_folders(group_id);

-- ── media_assets gets a folder FK ──────────────────────────
-- NULL = root level (not inside any folder)
ALTER TABLE media_assets
  ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES media_folders(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ma_folder_id
  ON media_assets(folder_id);

-- ── content_plans get image sourcing config ────────────────
-- image_mode: 'none' (default) | 'ai' | 'random_from_folders'
-- image_folder_ids: UUID[] — which folders to pick from (when mode = random_from_folders)
ALTER TABLE content_plans
  ADD COLUMN IF NOT EXISTS image_mode VARCHAR(20) NOT NULL DEFAULT 'none';

ALTER TABLE content_plans
  ADD COLUMN IF NOT EXISTS image_folder_ids JSONB;
