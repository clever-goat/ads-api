-- i18n support for notifications: key-based titles + user locale

-- Notification table: add template key + variables alongside the title fallback
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS title_key VARCHAR(100),
  ADD COLUMN IF NOT EXISTS title_vars JSONB DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS body_key VARCHAR(100),
  ADD COLUMN IF NOT EXISTS body_vars JSONB DEFAULT '{}';

-- User locale preference (stored with notification preferences)
ALTER TABLE notification_preferences
  ADD COLUMN IF NOT EXISTS locale VARCHAR(5) DEFAULT 'en';
