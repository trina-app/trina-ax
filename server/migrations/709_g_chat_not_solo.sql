-- min_compatible_reader: 1
-- A shared or project chat that more than one person wrote in, or that a guest was in (server/src/chat/solo-chat.ts;
-- docs/decisions/20261210-solo-project-chat-private-rules.md).
--   chats.not_solo_at: set the first time the server finds a second writer (a chat message or a people message of
--     another person) or a guest in the chat. From then on the chat is never solo again: the strict shared-chat rules
--     (Auto off, a card for every connector change, the read card, the one-time notices) hold for everyone in it, even
--     after a message is deleted or the guest leaves. A chat with no mark is solo for the one person who wrote in it.
-- Additive only (reader 1): an older build ignores the column and treats every shared chat as before.
-- Backfill: a chat whose user messages already have two writers is marked now.
ALTER TABLE chats ADD COLUMN not_solo_at TEXT;
UPDATE chats SET not_solo_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id IN (SELECT m.chat_id FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.role = 'user'
    GROUP BY m.chat_id HAVING COUNT(DISTINCT COALESCE(m.author_id, c.user_id)) > 1);
