-- Component A: the second factor moves from sign-in to opening the administrative interface ("step-up",
-- docs/decisions/20261205-admin-step-up-mfa.md, CASA 3.3.1). sessions.mfa_at now means "this sign-in passed a step-up"
-- (an authenticator code, a recovery code, a trusted device, or Google's own 2-Step Verification).
-- users.google_mfa_seen_at: when Google last vouched, with `amr` "mfa" and a recent `auth_time` in its id_token, that
--   this person's linked Google account passed its own 2-Step Verification (auth/google-login.ts). A person with it
--   "has a method" (changing methods needs a step-up with one they have); never shown.
-- sessions.step_up_locked_until: this sign-in's step-up is locked until then after MFA_SESSION_TRIES wrong codes in it
--   (sessions.mfa_failures, 139_a; routes/auth.ts withCodeLimit), and the count starts again. A wrong code never ends
--   a sign-in.
-- users.step_up_locked_until: the per-person lock across sign-ins (10 wrong codes in 15 minutes).
-- google_signin_codes.google_mfa, .auth_time: the desktop or phone app's Google sign-in keeps whether Google vouched
--   for its 2-Step Verification and when the person signed in at Google, applied when the app redeems its code.
-- turns.session_id: the sign-in that asked for a turn (chat/runtime.ts createTurn): its AI tools may manage only while
--   that sign-in passed its step-up (auth/manage-context.ts); NULL (a scheduled run, Slack, an older row): never.
-- Trusted devices (138_a) now slide: expires_at moves 30 days past the last use of the app on the device.
-- Additive only: an older build ignores the new columns (and asks at sign-in by its own rules).
ALTER TABLE users ADD COLUMN google_mfa_seen_at TEXT;
ALTER TABLE users ADD COLUMN step_up_locked_until TEXT;
ALTER TABLE sessions ADD COLUMN step_up_locked_until TEXT;
ALTER TABLE google_signin_codes ADD COLUMN google_mfa INTEGER NOT NULL DEFAULT 0;
ALTER TABLE google_signin_codes ADD COLUMN auth_time INTEGER;
ALTER TABLE turns ADD COLUMN session_id TEXT;
-- sign-ins that an older build held at a sign-in code step are ordinary sign-ins now
UPDATE sessions SET code_due_at = NULL WHERE code_due_at IS NOT NULL;
