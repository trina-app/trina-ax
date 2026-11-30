-- min_compatible_reader: 1
-- Component B: "Don't ask for sites in any profile" (docs/decisions/20261130-browser-all-profiles.md). A row: the person
-- chose it (Settings › Browser, or "모든 프로필에 적용" on a site card, an address card or an MCP app's ask page); every
-- browser profile of theirs, linked now or later, counts as "all sites" unless that profile is limited to its own list
-- (chrome_links.only_listed). No row: each profile's own choice (chrome_links.all_sites). Additive only (reader 1): an
-- older build ignores the table and asks as before.
CREATE TABLE user_chrome_all_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  via TEXT NOT NULL,
  created_at TEXT NOT NULL
);
