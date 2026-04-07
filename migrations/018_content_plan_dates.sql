-- Add start/end dates to content plans for campaign scheduling.

ALTER TABLE content_plans ADD COLUMN IF NOT EXISTS start_date DATE;
ALTER TABLE content_plans ADD COLUMN IF NOT EXISTS end_date DATE;
