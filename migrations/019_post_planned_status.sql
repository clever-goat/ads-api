-- Add 'planned' to posts status check constraint
ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_status_check;
ALTER TABLE posts ADD CONSTRAINT posts_status_check
  CHECK (status IN ('planned', 'draft', 'needs_review', 'approved', 'scheduled', 'published', 'failed', 'canceled'));
