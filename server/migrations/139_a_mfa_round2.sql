-- Component A: a trusted device (138_a, server/src/auth/mfa.ts) is bound to the authenticator and the password it was
-- trusted under (round 2 of the re-audit 2026-12-03). bound: SHA-256 of the person's id, password hash and
-- user_mfa.enabled_at when the code was entered. A sign-in on the device counts as verified only while the same three
-- hold, so a password change, an authenticator reset or a new enrolment made by any build (also one that did not know
-- this table and left its rows) ends the device.
-- Rows made before this column (bound NULL) are no longer trusted: those devices ask for the code once more.
-- Additive only: an older build ignores the columns and the table.
ALTER TABLE mfa_trusted_devices ADD COLUMN bound TEXT;
-- sessions.proved_at: when a secret (password, Google, invite or reset link, team link, setup) was proved for this
-- sign-in (auth/service.ts signIn). A sign-in made with the desktop app's one-time code keeps the browser sign-in's; a
-- Chrome panel or MCP connector row has none. Only "proved minutes ago" lets a sign-in at its code step add an
-- authenticator without the password again (routes/auth.ts startMfaEnrolment). Rows made before: NULL (never fresh).
ALTER TABLE sessions ADD COLUMN proved_at TEXT;
-- mfa_code_nets: networks (rate-limit.ts codeNet: an IPv4 /24, an IPv6 /48) where the person passed the code step;
-- there only the per-sign-in limit applies to their codes, so nobody else's failures elsewhere, nor their own typo,
-- keeps them out (routes/auth.ts withCodeLimit). Kept 90 days from the last pass; gone with an authenticator reset.
CREATE TABLE IF NOT EXISTS mfa_code_nets (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  net TEXT NOT NULL,
  last_at TEXT NOT NULL,
  PRIMARY KEY (user_id, net)
);
-- sessions.mfa_failures: wrong codes entered in this sign-in, ever (no window): at MFA_SESSION_TRIES the sign-in ends,
-- so a held sign-in is never a lasting supply of guesses. sessions.code_due_at: a sign-in made at its code step must
-- enter the code by then or it ends (AuthService.resolve); NULL for one that was not held when made.
ALTER TABLE sessions ADD COLUMN mfa_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN code_due_at TEXT;
-- sessions.held_net: the address (rate-limit.ts limitIp: IPv4, IPv6 /64; "tunnel:" first through the office tunnel) a held sign-in came
-- from. A person keeps at most a few held sign-ins per address: a new one ends the oldest of that address only, so
-- sign-ins made elsewhere never end the real person's sign-in at its code step.
ALTER TABLE sessions ADD COLUMN held_net TEXT;
