-- Add scheduling mode to content_plans for Calendar Intelligence vs manual flow
ALTER TABLE content_plans
  ADD COLUMN scheduling_mode VARCHAR(20) NOT NULL DEFAULT 'manual';

-- Backfill (already covered by DEFAULT, but explicit for safety)
UPDATE content_plans SET scheduling_mode = 'manual' WHERE scheduling_mode IS NULL;
