-- Component A: a trusted device (138_a, server/src/auth/mfa.ts) is bound to the authenticator and the password it was
-- trusted under (round 2 of the re-audit 2026-12-03). bound: SHA-256 of the person's id, password hash and
-- user_mfa.enabled_at when the code was entered. A sign-in on the device counts as verified only while the same three
-- hold, so a password change, an authenticator reset or a new enrolment made by any build (also one that did not know
-- this table and left its rows) ends the device.
-- Rows made before this column (bound NULL) are no longer trusted: those devices ask for the code once more.
-- Additive only: an older build ignores the column.
ALTER TABLE mfa_trusted_devices ADD COLUMN bound TEXT;
