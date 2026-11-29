-- min_compatible_reader: 1
-- Component C: integration_icons, the service icon of a connection that is not in the app's list (a custom connector:
-- the listed services, the apps on the computer and Google's apps have icons of their own in the web app).
-- docs/decisions/20261129-connector-icons.md, server/src/integrations/connections/icon.ts.
--   One row per connection, at most: the icon found on the service's own website (source 'site', by the rules of
--   onboarding/site-icon.ts), by the AI that connected it ('ai', a hook for later), or uploaded by whoever manages the
--   connection ('upload'); or a look that found nothing ('none', looked again after 7 days or at a new address) or a
--   person's Remove ('removed': the letter tile stays, never looked for again until they upload one).
--   url: the connection's address the row is for (a new address looks again unless a person chose: upload, removed).
--   bytes: a PNG (or a checked PNG / JPEG / WebP upload without ffmpeg), at most 1 MiB; version: the start of its
--   SHA-256 (the web's ?v=). Goes with its connection (ON DELETE CASCADE).
-- A new table only: an older build ignores it (the letter tile, as before), so this needs no newer reader. Additive only.
CREATE TABLE integration_icons (
  integration_id TEXT PRIMARY KEY REFERENCES integrations(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('site','ai','upload','none','removed')),
  bytes BLOB,
  type TEXT,
  width INTEGER,
  height INTEGER,
  version TEXT,
  updated_at TEXT NOT NULL,
  CHECK ((bytes IS NULL) = (source IN ('none','removed')))
);
