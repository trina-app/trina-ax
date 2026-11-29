-- min_compatible_reader: 1
-- Component B: a link made from the extension's own icon knows its browser profile by a tag the team's Connect page keeps
-- in that profile's own storage for the team (docs/decisions/20261130-browser-relink-and-phone.md). Removing the
-- extension leaves the tag: Connect from the icon again renews that one link instead of a second row (QA run 3, A-75).
-- 470: 469 is the highest b on dev. Additive only (reader 1): an older build ignores the column.
ALTER TABLE chrome_pair_codes ADD COLUMN profile_tag TEXT;
ALTER TABLE chrome_links ADD COLUMN profile_tag TEXT;
