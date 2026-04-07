-- Allow content_plan_id to be NULL on posts (for published posts detached from deleted plans)
ALTER TABLE posts ALTER COLUMN content_plan_id DROP NOT NULL;
