-- min_compatible_reader: 1
-- Component B: the AI may search a linked browser profile's history (search_browser_history,
-- docs/decisions/20261129-browser-history-search.md). history_off = 1: the person turned it off for that profile in
-- Settings › Browser (the server refuses, the extension drops Chrome's permission). Default on: Chrome's own prompt is
-- the person's first yes.
-- 468: 466 is the highest b on dev; 467 is #792 (chrome_panel_sessions). Additive only (reader 1): an older build ignores the column (and has no such tool).
ALTER TABLE chrome_links ADD COLUMN history_off INTEGER NOT NULL DEFAULT 0;
