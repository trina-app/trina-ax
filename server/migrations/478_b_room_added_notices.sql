-- min_compatible_reader: 1
-- Component B (rooms, 478; 477 is open PR #961): someone added me to a group chat or a private channel (rooms/service.ts createGroup and invite)
-- leaves one quiet Activity line "{who} added you to {chat}", never a push (docs/decisions/20261202-activity-quiet-cleanup.md).
-- Before, the room only appeared in the list, empty, until someone wrote.
--   room_added_notices: one row per person added (source_id = the room's "created"/"added" event line, a message id;
--     room_id its room). Who added them and the chat's name are read when the notice is read, never stored here.
--     notification_inbox has a fixed event_type CHECK list and tables are never rebuilt, so this has its own table, as
--     project_notices does. No OS push.
-- Additive only (reader 1): an older build does not list them.
CREATE TABLE room_added_notices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK(event_type IN ('room.added')),
  source_id TEXT NOT NULL,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  read_at TEXT,
  suppressed INTEGER NOT NULL DEFAULT 0 CHECK(suppressed IN (0,1)),
  UNIQUE(user_id,event_type,source_id)
);
CREATE INDEX room_added_notices_user_page ON room_added_notices(user_id,suppressed,created_at DESC,id DESC);
CREATE INDEX room_added_notices_retention ON room_added_notices(created_at);
CREATE INDEX room_added_notices_room ON room_added_notices(user_id,room_id,read_at);
