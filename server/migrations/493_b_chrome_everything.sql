-- min_compatible_reader: 1
-- 493: 492 is the highest b on dev. Component B: the person's one Always allow of the one question
-- (docs/decisions/20261217-chrome-ext-one-prompt.md): Trina's AI AND the AI apps they connected to Trina AX (over Trina
-- AX MCP and the helper program on the computer) may use every site in all their browser profiles, now and later, and
-- the history where history search is on. A row: they pressed Always allow on the chat's one-question site card, the
-- address card's three-choice form, or the history window that names sites too. Kept apart from the older answers
-- (user_chrome_all_profiles, user_chrome_history_yes, chrome_links.all_sites), which named Trina's AI only and keep
-- covering exactly what they did: no backfill. Turning all sites in every profile off, or history off for any profile,
-- in Settings › AI browser deletes the row, and so does unlinking the person's last profile. Additive only (reader 1):
-- an older build ignores the table.
CREATE TABLE user_chrome_everything (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  via TEXT NOT NULL,
  created_at TEXT NOT NULL
);
