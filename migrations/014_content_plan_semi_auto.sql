-- Add semi_auto to publish_mode check constraint

ALTER TABLE content_plans DROP CONSTRAINT IF EXISTS content_plans_publish_mode_check;
ALTER TABLE content_plans ADD CONSTRAINT content_plans_publish_mode_check
  CHECK (publish_mode IN ('manual', 'semi_auto', 'autopilot'));
