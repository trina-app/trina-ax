-- min_compatible_reader: 1
-- Comments under Trina's answers (docs/decisions/20261211-comments-under-answers.md; server/src/chat/people-messages.ts).
-- 489: origin/dev's highest in B's range is 487, and an open PR (#1368, on hold) holds 488.
--   chat_people_messages.answer_id: the answer (a row of `messages`, role 'assistant') a comment is under; NULL: a comment
--     on the chat itself (a shared chat with no answer yet). Every people message written before this goes under the
--     answer right before it in its chat (the newest answer made at or before it), or on the chat when there was none:
--     nothing is lost, only placed.
--   chat_comment_reads: where each person has read a comment list to (one per answer, '' for the chat's own), so "N
--     comments" turns orange only while there are unread ones.
-- Additive only (reader 1): an older build ignores the column and the table and shows people messages as before.
ALTER TABLE chat_people_messages ADD COLUMN answer_id TEXT;
UPDATE chat_people_messages SET answer_id = (
  SELECT m.id FROM messages m WHERE m.chat_id = chat_people_messages.chat_id AND m.role = 'assistant' AND m.created_at <= chat_people_messages.created_at
  ORDER BY m.created_at DESC, m.id DESC LIMIT 1
) WHERE answer_id IS NULL;
CREATE INDEX IF NOT EXISTS chat_people_messages_answer ON chat_people_messages(chat_id, answer_id);
CREATE TABLE chat_comment_reads (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answer_key TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, user_id, answer_key)
);
CREATE INDEX chat_comment_reads_user ON chat_comment_reads(user_id);
