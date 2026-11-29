-- min_compatible_reader: 1
-- Component B: "Allow all sites in this profile" for a linked browser profile
-- (docs/decisions/20261129-chrome-profile-allow-all.md). all_sites = 1: the AI uses any site there without a site card
-- (the extension's hard blocks and its banking/payment rule stay). only_listed and all_sites are never both 1.
-- 466: 465 is the highest b on dev. Additive only (reader 1): an older build ignores the column (and asks as before).
ALTER TABLE chrome_links ADD COLUMN all_sites INTEGER NOT NULL DEFAULT 0;
