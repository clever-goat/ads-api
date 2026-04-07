-- Schedule slots: recurring weekly time slots for semi-auto content plans.
-- Each row = one post time per week (e.g. Monday 14:00).
-- Not date-bound — represents a repeating pattern.

CREATE TABLE IF NOT EXISTS schedule_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_plan_id UUID NOT NULL REFERENCES content_plans(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),  -- 0=Mon, 6=Sun
  time VARCHAR(5) NOT NULL,  -- "14:00"
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_schedule_slots_content_plan ON schedule_slots(content_plan_id);
