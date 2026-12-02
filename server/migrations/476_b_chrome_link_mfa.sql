-- Component B: a browser profile's side panel signs in as the person (chrome/panel.ts). For an owner or admin it
-- counts as having entered the second factor (auth/mfa.ts, CASA 3.3.1) only when the sign-in that made the pairing
-- code had: chrome_pair_codes.mfa_at copies that sign-in's sessions.mfa_at, the link keeps it at redeem
-- (chrome_links.mfa_at), and every panel session of the link starts with it. A link made before this build has none:
-- an owner's or admin's panel asks for nothing but a new link.
-- Additive only.
ALTER TABLE chrome_pair_codes ADD COLUMN mfa_at TEXT;
ALTER TABLE chrome_links ADD COLUMN mfa_at TEXT;
