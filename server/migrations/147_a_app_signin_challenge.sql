-- min_compatible_reader: 1
-- Component A: a desktop sign-in code asked for by the app itself ("Sign in" on its first screen, web /connect-app;
-- docs/decisions/20261231-app-sign-in.md) is bound to that app: challenge is the PKCE S256 challenge it sent, and only the
-- matching verifier spends the code (auth/app-signin.ts). NULL: a code from "Continue in the Mac app", as before.
-- Additive only (reader 1): an older build never makes such a code, and one left over dies in 3 minutes.
ALTER TABLE app_signin_codes ADD COLUMN challenge TEXT;
