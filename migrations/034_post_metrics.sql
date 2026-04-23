-- Analytics layer — store the platform-provided post ID and engagement metrics.
--
-- `posts.platform_post_id` is the ID on Facebook/LinkedIn/etc. We need it to
-- query the platform's insights APIs after publishing.
--
-- `post_metrics` stores one row per poll, so we can track growth over time
-- (e.g. reach at 1h, 6h, 24h, 7d, 30d). The latest snapshot is always
-- ORDER BY collected_at DESC LIMIT 1 for that post.
--
-- See: docs/manual/analytics.md (TBD)

ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS platform_post_id VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_posts_platform_post_id
  ON posts (platform_post_id)
  WHERE platform_post_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS post_metrics (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id         UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  platform        VARCHAR(20) NOT NULL,
  collected_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  impressions     INTEGER DEFAULT 0,   -- total times shown
  reach           INTEGER DEFAULT 0,   -- unique users reached
  reactions       INTEGER DEFAULT 0,   -- likes + loves + hahas + etc
  comments        INTEGER DEFAULT 0,
  shares          INTEGER DEFAULT 0,
  clicks          INTEGER DEFAULT 0,
  video_views     INTEGER DEFAULT 0,

  -- (reactions + comments + shares + clicks) / impressions, as %
  engagement_rate DECIMAL(6,3),

  raw             JSONB DEFAULT '{}'::jsonb,  -- full platform payload

  error           TEXT                         -- if the poll failed
);

CREATE INDEX IF NOT EXISTS idx_post_metrics_post_time
  ON post_metrics (post_id, collected_at DESC);

CREATE INDEX IF NOT EXISTS idx_post_metrics_platform_time
  ON post_metrics (platform, collected_at DESC);
