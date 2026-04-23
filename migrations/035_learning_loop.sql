-- AI Learning Loop — per-post and per-brand-identity toggles.
--
-- `posts.excluded_from_learning`: user can opt a specific post out of being
-- used as a few-shot example (e.g. "that one was on-brand but performed well
-- for the wrong reason"). Defaults to false.
--
-- `brand_identities.learning_enabled`: project-level kill switch for the whole
-- loop. Defaults to true so new projects learn by default.
--
-- The thresholds (≥10 preliminary insights, ≥20 active few-shot, ≥50 rules)
-- are code constants in analytics/learning.constants.ts.
--
-- See: docs/manual/learning-loop.md (TBD)

ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS excluded_from_learning BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_posts_learning_candidates
  ON posts (group_id, platform, published_at DESC)
  WHERE status = 'published'
    AND excluded_from_learning = FALSE
    AND platform_post_id IS NOT NULL;

ALTER TABLE brand_identities
  ADD COLUMN IF NOT EXISTS learning_enabled BOOLEAN NOT NULL DEFAULT TRUE;
