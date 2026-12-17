-- min_compatible_reader: 1
-- A thread that goes on after someone joins is theirs to see (docs/decisions/20261217-late-joiner-thread-visibility.md).
--   room_messages.thread_last_seq: the seq of the thread's newest message, kept on the thread's first message (its root)
--     and on every reply of it; NULL for a message with no thread. Who sees a message goes by it (rooms/store.ts
--     seenSeq, SEE_SQL): a member who sees the room from their join on sees a whole thread when any message of it came
--     after their join, and none of it otherwise. Written with each new reply (rooms/store.ts bumpThread).
-- Backfilled from the replies there are. Additive (reader 1): an older build ignores the column and goes by the root's
-- seq as before (it shows less, never more); the replies it writes then leave the column behind, which again shows
-- less, never more, until the thread's next reply.
ALTER TABLE room_messages ADD COLUMN thread_last_seq INTEGER;
-- Only in 1:1s and group chats that are not a project's room (rooms/store.ts threadsOpenIn): a team room, the everyone
-- room and a project's room show their history by their own rule and keep the column NULL. Only replies for the whole
-- room count (an old room AI's private preview is one person's); a deleted reply counts, as at runtime (deleting a reply
-- never takes a thread back from those it reached).
UPDATE room_messages SET thread_last_seq = (SELECT MAX(r.seq) FROM room_messages r WHERE r.thread_root_id = room_messages.thread_root_id AND r.visibility = 'room')
  WHERE thread_root_id IS NOT NULL
    AND room_id IN (SELECT o.id FROM rooms o WHERE o.kind IN ('dm', 'group') AND NOT EXISTS (SELECT 1 FROM room_project_links l WHERE l.room_id = o.id AND l.mode = 'room'));
UPDATE room_messages SET thread_last_seq = (SELECT MAX(r.seq) FROM room_messages r WHERE r.thread_root_id = room_messages.id AND r.visibility = 'room')
  WHERE thread_root_id IS NULL AND id IN (SELECT thread_root_id FROM room_messages WHERE thread_root_id IS NOT NULL)
    AND room_id IN (SELECT o.id FROM rooms o WHERE o.kind IN ('dm', 'group') AND NOT EXISTS (SELECT 1 FROM room_project_links l WHERE l.room_id = o.id AND l.mode = 'room'));
--   room_members.threads_from_seq: the lowest seq of a thread's first message the member sees from before where they see
--     the room from (a thread that went on after their join), NULL for none. Only where their reads start on the
--     (room_id, seq) index (rooms/store.ts seeFloor), never what they see: a value too high would hide such a root, so it
--     is only ever lowered (rooms/store.ts bumpThread) and a member row made anew starts with NULL.
ALTER TABLE room_members ADD COLUMN threads_from_seq INTEGER;
UPDATE room_members SET threads_from_seq = (SELECT MIN(r.seq) FROM room_messages r WHERE r.room_id = room_members.room_id AND r.thread_root_id IS NULL
    AND r.seq <= COALESCE(room_members.history_from_seq, room_members.visible_from_seq) AND r.thread_last_seq > COALESCE(room_members.history_from_seq, room_members.visible_from_seq))
  WHERE COALESCE(history_from_seq, visible_from_seq) > 0;
