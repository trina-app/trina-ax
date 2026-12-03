-- Component A: a device that entered an authenticator code may be trusted for 30 days (server/src/auth/mfa.ts,
-- docs/decisions/20261203-admin-mfa-google.md). A new sign-in of the same person that carries a live token of this table
-- in its __Host-mfa_device cookie counts as verified (sessions.mfa_at) without asking for the code again.
-- client, user_agent: the sign-in that entered the code (Settings › Security names the device with them).
-- token_hash: SHA-256 of 32 random bytes; the token itself is only in the device's HttpOnly cookie. expires_at: 30 days
--   after the code was entered, never extended by use. Only a TOTP code makes one (never a recovery code).
-- Every row of a person goes when their sessions all end (password change or reset, authenticator reset, disabled,
-- deleted), when they become a member, and from Settings › Security › "Forget trusted devices".
-- Additive only: an older build ignores the table (and asks for the code at every sign-in, as before).
CREATE TABLE IF NOT EXISTS mfa_trusted_devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  client TEXT NOT NULL DEFAULT 'web',
  user_agent TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS mfa_trusted_devices_user ON mfa_trusted_devices(user_id, expires_at);
-- remote_mcp_grants.mfa_at: when the sign-in that approved an MCP connector had entered its second factor (NULL: it had
--   not). Where every owner and admin must use a code (the team setting, Google data, the server's environment), the
--   group tools (mcp:admin) work only for a grant approved with it (connectors/remote-mcp/tools.ts); one approved before
--   loses mcp:admin at its next group tool and the person approves the connection again. Unknown for older grants: NULL.
ALTER TABLE remote_mcp_grants ADD COLUMN mfa_at TEXT;
