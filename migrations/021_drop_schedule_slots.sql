-- Drop schedule_slots table — no longer needed.
-- Planned posts are now generated directly into the posts table
-- by PlannedPostGeneratorService (algorithmic or AI Calendar Intelligence).

DROP TABLE IF EXISTS schedule_slots;
