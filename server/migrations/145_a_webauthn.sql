-- Component A: passkeys (WebAuthn) as the first step-up method of owners and admins, and a trusted device that records
-- the method that trusted it (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md sections 4 and 7,
-- server/src/auth/passkeys.ts). Numbered 145: 144 (a_brand_kits) is the highest A migration on dev.
-- user_webauthn: one row per passkey of a person. credential_id: the authenticator's credential id (base64url), unique
--   across the server. public_key: the COSE public key (base64url); not secret, but bound to the person. rp_id: the host
--   it was made for (the team's own host, never a parent domain): it is offered only there. sign_count: the last
--   counter the authenticator gave. transports: JSON array of hints for the browser. aaguid: the authenticator model.
--   backed_up: the passkey is synced (iCloud Keychain, Google Password Manager). name: what the person sees in Settings.
--   suspect_at: its counter went backwards (a cloned key): it is refused until removed.
-- webauthn_challenges: one live challenge per sign-in and purpose (register | assert), 32 random bytes, 5 minutes,
--   spent once (deleted when used), with the page's origin and host it was made for.
-- users.webauthn_handle: the random 32-byte user handle the person's passkeys carry (never their user id).
-- mfa_trusted_devices.method_id: the method that trusted the device ('totp', 'google', 'sms:<id>', 'passkey:<id>');
--   removing that method ends the device. NULL: a device trusted by an older build (bound as before).
-- Removing the method, an owner's or the server's mfa-reset, becoming a member and deleting the account remove the
-- person's rows. Additive only: an older build ignores the tables and the columns (a passkey-only owner or admin meets
-- its first-time setup there).
CREATE TABLE IF NOT EXISTS user_webauthn (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  aaguid TEXT,
  backed_up INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  suspect_at TEXT
);
CREATE INDEX IF NOT EXISTS user_webauthn_user ON user_webauthn(user_id);
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  challenge TEXT NOT NULL,
  origin TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS webauthn_challenges_session ON webauthn_challenges(session_id, purpose);
ALTER TABLE users ADD COLUMN webauthn_handle TEXT;
ALTER TABLE mfa_trusted_devices ADD COLUMN method_id TEXT;
-- the last step-up of this sign-in made with a method (a code, a passkey, a text, Google), not by a trusted device; and
-- whether a trusted device may step it up again (0 after adding a way to confirm found the check too old)
ALTER TABLE sessions ADD COLUMN mfa_checked_at TEXT;
ALTER TABLE sessions ADD COLUMN mfa_recheck INTEGER NOT NULL DEFAULT 0;
