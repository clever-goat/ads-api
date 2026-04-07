-- Add 'generating' to content_plans status check constraint
ALTER TABLE content_plans DROP CONSTRAINT IF EXISTS content_plans_status_check;
ALTER TABLE content_plans ADD CONSTRAINT content_plans_status_check
  CHECK (status IN ('generating', 'active', 'paused', 'archived'));
