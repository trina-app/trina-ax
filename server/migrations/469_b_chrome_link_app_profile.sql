-- min_compatible_reader: 1
-- Component B: which profile of which computer a link made through the desktop app is
-- (docs/decisions/20261130-browser-qa-run2.md). The app knows the profile it opened (its computer's id, the browser and
-- the profile's folder); the page asks for the pair code with it, and the link keeps it. Settings › Browser, the MCP
-- list and connect_browser_profile then match a link to the computer's profile by it, not by name (QA run 2: a wrong row
-- hidden, phantom rows, "not connected yet" after a link), and a relink of the same profile renews its link.
-- 469: 468 is the highest b on dev. Additive only (reader 1): an older build ignores the column.
ALTER TABLE chrome_pair_codes ADD COLUMN app_profile TEXT;
ALTER TABLE chrome_links ADD COLUMN app_profile TEXT;
