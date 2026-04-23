-- Admin action audit log — who did what, when, against whom.
--
-- post_revisions covers content-level auditing; this table is for
-- organization + user-account level actions that don't touch posts:
-- role changes, member removals, organization deletes, user deletions.
--
-- Intent: incident response, GDPR access records, support investigations.
-- Retention: keep indefinitely (write-once) unless/until legal requires trim.
--
-- See: docs/manual/security.md#8-audit-trail

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Who performed the action (the authenticated caller).
  actor_user_id    UUID,
  actor_email      VARCHAR(255),             -- snapshot — actor may be deleted later

  -- What happened. Free-form string for future flexibility, but keep the
  -- convention `<resource>.<verb>` e.g. `member.role_changed`, `user.deleted`.
  action           VARCHAR(100) NOT NULL,

  -- Target resource. `type` is `user`, `organization`, `group`, `member`, etc.
  target_type      VARCHAR(50),
  target_id        UUID,

  -- Scope context — which org/group the action happened in.
  organization_id  UUID,
  group_id         UUID,

  -- Optional before/after payloads for state transitions (e.g. role change).
  -- JSONB so we can query by path later if needed.
  before_state     JSONB,
  after_state      JSONB,

  -- Additional metadata: IP, user-agent, reason string, related IDs, etc.
  metadata         JSONB NOT NULL DEFAULT '{}',

  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Query patterns: "what did X do recently", "what happened to user Y", "all admin activity in org Z".
CREATE INDEX IF NOT EXISTS admin_audit_log_actor_idx
  ON admin_audit_log (actor_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS admin_audit_log_target_idx
  ON admin_audit_log (target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS admin_audit_log_org_idx
  ON admin_audit_log (organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS admin_audit_log_action_idx
  ON admin_audit_log (action, created_at DESC);
