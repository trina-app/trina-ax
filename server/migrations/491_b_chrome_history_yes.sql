-- min_compatible_reader: 1
-- 491: 490 is the highest b on dev. Component B: the person's one yes to Trina's AI searching the browsing history of every browser profile of theirs,
-- linked now or later (search_browser_history, docs/decisions/20261215-history-one-ask-all-profiles.md). A row: they
-- pressed "Always allow" on the one window that asks; no other profile shows its own window for it (Chrome still asks
-- once in a profile that has not given its own permission). Turning history off for any profile in Settings › AI browser
-- deletes the row. Only Trina's own AI uses it: the person's MCP apps keep the per-profile yes. Additive only
-- (reader 1): an older build ignores the table and asks per profile as before.
CREATE TABLE user_chrome_history_yes (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
