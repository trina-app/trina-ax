-- min_compatible_reader: 1
-- Component B: a room's side chat shared with the people of its room (docs/decisions/20261202-side-chat-share-room.md,
-- plan docs/AGENTS/plan/20261202-0959-side-chat-share-room.md).
--   chats.room_shared_at: set while a side chat (side_room_id) is shared with its room's members. The chat is then a
--     chat shared with people (people_shared_at set too, no chat_audience rows): who sees it is its creator and the
--     active non-guest members of that room, read per request (chat/chat-audience.ts), only while the room is not
--     archived and its creator is still in it. An older build sees a people-shared chat with nobody listed: its
--     creator's alone.
-- Additive only (reader 1). 476 is the highest component B migration on dev.
ALTER TABLE chats ADD COLUMN room_shared_at TEXT;
