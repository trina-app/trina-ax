-- min_compatible_reader: 1
-- Component B: Trina in Chrome's side panel (docs/decisions/20261129-chrome-side-panel.md, server/src/chrome/panel.ts).
-- A linked browser profile's panel signs in with its link (no sign-in in the profile): a short session row of the
-- person with chrome_link_id set. Such a session reaches only the panel's endpoints (auth/panel-endpoints.ts), is not
-- listed among the person's devices, and ends with its link (ON DELETE CASCADE: Disconnect, 30 days unused, sign out
-- everywhere).
-- 705: 703 is the highest on dev and 704 is taken by the open browser-history branch. Additive only (reader 1): an
-- older build reads such a row as one more web sign-in until it expires (12 hours).
ALTER TABLE sessions ADD COLUMN chrome_link_id TEXT REFERENCES chrome_links(id) ON DELETE CASCADE;
CREATE INDEX sessions_chrome_link ON sessions(chrome_link_id) WHERE chrome_link_id IS NOT NULL;
