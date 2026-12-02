-- Component A: a second factor (TOTP, RFC 6238) for owners and admins (CASA 3.3.1, docs/decisions/20261202-casa-admin-mfa-uploads.md).
-- user_mfa: one authenticator per person. secret_enc: the base32 secret, AES-256-GCM sealed with <secrets>/mfa/credentials.key
--   (AAD "mycel-cred-v1|<user id>|totp", credentials/vault.ts), never in plaintext. enabled_at NULL = enrolment started
--   and not confirmed with a code yet. last_step: the newest 30-second step a code was accepted for (a code is never
--   accepted twice).
-- user_mfa_recovery: ten one-time recovery codes per person, only their SHA-256; used_at set when spent.
-- sessions.mfa_at: when a code was entered in this sign-in. An owner's or admin's session without it reaches no admin
--   or owner endpoint (http/route.ts enforceAuth).
-- Additive only: older builds ignore the new tables and column.
CREATE TABLE IF NOT EXISTS user_mfa (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  enabled_at TEXT,
  last_step INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_mfa_recovery (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY (user_id, code_hash)
);
ALTER TABLE sessions ADD COLUMN mfa_at TEXT;
-- CASA 1.1.2: a temporary password is valid 48 hours (shared/src/temp-password.ts TEMP_PASSWORD_TTL_HOURS, was 7 days);
-- one set before this build keeps at most 48 hours from now.
UPDATE users SET temp_password_expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+48 hours')
  WHERE must_change_password = 1 AND temp_password_expires_at IS NOT NULL AND temp_password_expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+48 hours');
-- MCP connectors approved before this build hold mcp:admin (the group tools) without a second factor: it is taken off
-- (connectors/remote-mcp/oauth.ts now grants it only from a sign-in that entered its code); the person approves the
-- connection again to get it back.
UPDATE remote_mcp_grants SET scopes = (SELECT json_group_array(value) FROM json_each(remote_mcp_grants.scopes) WHERE value != 'mcp:admin')
  WHERE EXISTS (SELECT 1 FROM json_each(remote_mcp_grants.scopes) WHERE value = 'mcp:admin');
