-- min_compatible_reader: 1
-- 494: 493 is the highest b on dev. "@전체" (@everyone) in a shared chat's comments
-- (docs/decisions/20261221-comment-mention-everyone.md; server/src/chat/people-messages.ts).
--   chat_people_messages.mentions_all: 1 when the comment mentions everyone who sees the chat (its text has the rooms'
--     "@<word>": shared/src/api/rooms.ts roomMentionAllIn). The notices were made at the send; the mark only draws the
--     word as a mention and keeps an edit from adding it.
-- Additive only (reader 1): an older build ignores the column and shows "@전체" as plain text.
ALTER TABLE chat_people_messages ADD COLUMN mentions_all INTEGER NOT NULL DEFAULT 0;
