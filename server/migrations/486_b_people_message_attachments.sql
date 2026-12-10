-- min_compatible_reader: 1
-- Component B: photos and files on a shared chat's people messages (docs/decisions/20261210-people-message-attachments.md;
-- server/src/chat/people-messages.ts). 486: origin/dev's highest in B's range was 485 when this was written.
--   chat_people_messages.attachments: the files a people message carries, a JSON array as messages.attachments (a file
--     kept with a chat shared with people, source 'chat'; a team-file reference in a project's chat, source 'team').
--     Stored where the chat's messages to Trina already put them; a people message only makes a chat file "sent"
--     (chat/chat-files.ts carriers), so whoever sees the chat now opens it, as for a message to Trina.
-- Additive only (reader 1): an older build never reads the column; after a rollback such a message shows its text only.
ALTER TABLE chat_people_messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';
