-- min_compatible_reader: 1
-- The rooms and teammates a scheduled task's runs post to (server/src/tools/schedules.ts schedule_create `post_to`,
-- docs/decisions/20261213-scheduled-post-to-room.md): JSON [{"kind":"room"|"person","id":…}], written when the
-- person says yes on the task's card, which names them. A run posts there without a card (chat/post-to-room.ts), and
-- nowhere else. NULL: the task posts nowhere, as before.
-- Additive only (reader 1): an older build ignores the column, and its runs post nowhere without "Always allow", as before.
ALTER TABLE schedules ADD COLUMN post_places TEXT;
