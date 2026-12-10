-- Folder sync, PR 1c (docs/decisions/20261205-folder-sync-purge.md; code server/src/sync/rewrite.ts). When content is
-- deleted for good, the nightly rewrite removes it from a synced folder's history and keeps every other point.
-- purged_at: when content was last removed from this history (the Version history dialog says so in one line).
-- purged_paths: JSON list of the paths that last left the history (at most 2,000; folder-relative), so a computer whose
-- point is from before the rewrite is told to delete them. Additive only (reader 1): an older build ignores them.
ALTER TABLE sync_roots ADD COLUMN purged_at TEXT;
ALTER TABLE sync_roots ADD COLUMN purged_paths TEXT;
