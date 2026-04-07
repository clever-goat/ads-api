-- Add group_id to notifications for group-level scoping
-- NULL = org-wide notification (all members see it)
-- Set = only group members see it

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES groups(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_notifications_group_id ON notifications(group_id);
