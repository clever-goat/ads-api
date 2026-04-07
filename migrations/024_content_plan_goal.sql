-- Add goal field to content_plans for Calendar Intelligence prompt strategy
ALTER TABLE content_plans
  ADD COLUMN goal VARCHAR(20) DEFAULT 'general';

-- Backfill existing rows
UPDATE content_plans SET goal = 'general' WHERE goal IS NULL;
