-- Finalize: owner_user_id is required and unique (1:1 user-org)
ALTER TABLE organizations ALTER COLUMN owner_user_id SET NOT NULL;
ALTER TABLE organizations ADD CONSTRAINT organizations_owner_unique UNIQUE (owner_user_id);
