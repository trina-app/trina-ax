-- min_compatible_reader: 1
-- Component A: a deleted group's folder (plan docs/AGENTS/plan/20261202-1132-files-sharing-p1.md;
-- docs/decisions/20261202-files-sharing-p1.md). Deleting a group closes its folder to its members at once (the files
-- stay, admins only). Each member who lost it gets one Activity row 'group.deleted': "<admin> deleted the group <name>.
-- Its folder <folder> is now open to admins only."
--   group_notices: one row per person told (source_id = the id of the group.delete audit row, which keeps the group's
--     name and folder; never any text here). notification_inbox has a fixed event_type CHECK list and tables are never
--     rebuilt, so it gets its own table, as project_notices (284) did. No OS push.
-- 137: 136 is the highest of component A on dev; no open pull request uses 137.
-- Additive only (reader 1): an older build does not know the table.
CREATE TABLE group_notices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK(event_type IN ('group.deleted')),
  source_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT,
  suppressed INTEGER NOT NULL DEFAULT 0 CHECK(suppressed IN (0,1)),
  UNIQUE(user_id,event_type,source_id)
);
CREATE INDEX group_notices_user_page ON group_notices(user_id,suppressed,created_at DESC,id DESC);
CREATE INDEX group_notices_retention ON group_notices(created_at);
