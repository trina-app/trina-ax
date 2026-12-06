-- Component A: a text message (SMS) code as a step-up method for owners and admins on HOSTED servers
-- (docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md, server/src/auth/sms.ts). The hosting service sends the text
-- (shared/src/cloud-protocol/sms.ts); this server makes the code and keeps only its hash.
-- mfa_sms: a person's number. At most one confirmed number (verified_at set) and one being confirmed (verified_at NULL:
--   enrolling, or changing the number while the old one stays in force) per person. phone_enc: the E.164 number,
--   AES-256-GCM sealed with the server's credentials key like the authenticator secret (credentials/vault.ts, AAD bound
--   to the person and the kind "sms"; credentials-rekey covers it: auth/mfa.ts rekeyMfa). last4 is all that is ever
--   shown. id: the method id, part of the trusted-device binding while a confirmed number exists. consent_at: the
--   consent line was shown and ticked. Rows not confirmed within 15 minutes go (auth/sweeper.ts).
-- mfa_sms_codes: one row per send. code_hash: SHA-256 of the code, NULL once used or expired; sms_id: the number it went
--   to (an enrol code confirms only that one). result: the hosting service's answer to the send (accepted | refused |
--   rate_limited | off | error). No number, no code. Rows go after 30 days.
-- Removing the method, an owner's or the server's mfa-reset, becoming a member and deleting the account remove both
-- tables' rows of the person.
-- Additive only: an older build ignores both tables (an SMS-only owner or admin meets its first-time setup there).
CREATE TABLE IF NOT EXISTS mfa_sms (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone_enc TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  last4 TEXT NOT NULL,
  country TEXT NOT NULL,
  consent_at TEXT NOT NULL,
  verified_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS mfa_sms_verified ON mfa_sms(user_id) WHERE verified_at IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mfa_sms_pending ON mfa_sms(user_id) WHERE verified_at IS NULL;
CREATE TABLE IF NOT EXISTS mfa_sms_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sms_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mfa_sms_codes_user ON mfa_sms_codes(user_id, created_at);
