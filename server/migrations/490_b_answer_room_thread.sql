-- min_compatible_reader: 1
-- An answer sent to a room with "대화방에 보내기" starts a thread there (server/src/chat/answer-room-threads.ts;
-- docs/decisions/20261210-answer-to-room-thread.md). Additive only (reader 1):
--   room_messages.shared_chat_id / shared_message_id: the chat and the answer a message sent with the button came from
--     (a timeline message, never a thread reply). NULL for every other message. Read by the chat's messages (the line
--     "being discussed in a room" under the answer), by Trina's turn (the thread's replies, for an asker in the room) and
--     by the room's messages ("View in chat", for a viewer who may open that chat).
-- An older build ignores both columns: the message stays the shared answer it was.
ALTER TABLE room_messages ADD COLUMN shared_chat_id TEXT;
ALTER TABLE room_messages ADD COLUMN shared_message_id TEXT;
CREATE INDEX IF NOT EXISTS room_messages_shared_answer ON room_messages(shared_message_id) WHERE shared_message_id IS NOT NULL;
-- (the chat-delete trigger below finds a chat's links by it: without it, a purge scans every room message)
CREATE INDEX IF NOT EXISTS room_messages_shared_chat ON room_messages(shared_chat_id) WHERE shared_chat_id IS NOT NULL;
-- A chat purged or removed with its account (or an answer of it deleted) leaves no link behind: the room message keeps
-- its card, and no chat id is kept for anyone ("View in chat" and the chat's line need the chat).
CREATE TRIGGER IF NOT EXISTS room_messages_shared_chat_gone AFTER DELETE ON chats BEGIN
  UPDATE room_messages SET shared_chat_id = NULL, shared_message_id = NULL WHERE shared_chat_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS room_messages_shared_answer_gone AFTER DELETE ON messages BEGIN
  UPDATE room_messages SET shared_chat_id = NULL, shared_message_id = NULL WHERE shared_message_id = OLD.id;
END;
