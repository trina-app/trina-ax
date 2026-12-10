-- min_compatible_reader: 1
-- Component B: a shared chat is a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md,
-- docs/decisions/20261210-main-box-mentions.md; server/src/chat/people-messages.ts). 484: origin/dev's highest in B's
-- range was 483 when this was written.
--   chat_people_messages: what people write to each other in a shared chat. Never a turn and never in `messages`, so no
--     tree query (versions, Edit siblings, pathTo) can take one for a question. author_id has no foreign key: a removed
--     account's messages stay under its tombstone name, as thread replies. mentions: the people it mentions (a JSON
--     array of ids), kept only for people who saw the chat at send time. reply_kind / reply_id: the message it quotes
--     ('message': a row of `messages`, a question or an answer; 'people': a row of this table), rendered at read time
--     for each viewer, never copied. reply_quote: a quote made static (JSON) in a fork's copy only. client_id: the
--     sender's id for this send (a send again posts once). edited_at: "(edited)"; deleted_at: a "deleted message" stub
--     (its text, mentions and quote are cleared).
--   messages.reply_kind / reply_id / reply_quote / mentions: the same for a message to Trina.
--   chat_notify_levels: a person's level for one chat ('all', 'mentions', 'off'); none: their room default, else the
--     chat's kind. Filled from chat_mutes as 'off' (that table stays for an older build).
--   chat_people_notices / chat_people_push_deliveries: the notices of people messages, beside chat_message_notices
--     (whose source_id must stay a `messages` row), with the same columns; a deleted people message takes its notices.
--   chat_notices_all: both notice tables in one view (source_kind 'answer' | 'people'), read by every reader.
-- Additive only (reader 1): an older build reads none of this; after a rollback people messages are not shown there and
-- start nothing, and the conversation with Trina is as before.
CREATE TABLE chat_people_messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  author_id TEXT,
  content TEXT NOT NULL,
  mentions TEXT NOT NULL DEFAULT '[]',
  reply_kind TEXT CHECK (reply_kind IS NULL OR reply_kind IN ('message','people')),
  reply_id TEXT,
  reply_quote TEXT,
  client_id TEXT,
  fork_copy INTEGER NOT NULL DEFAULT 0 CHECK (fork_copy IN (0,1)),
  created_at TEXT NOT NULL,
  edited_at TEXT,
  deleted_at TEXT
);
CREATE INDEX chat_people_messages_chat ON chat_people_messages(chat_id, created_at);
CREATE UNIQUE INDEX chat_people_messages_client ON chat_people_messages(author_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX chat_people_messages_author ON chat_people_messages(author_id);
CREATE INDEX chat_people_messages_reply ON chat_people_messages(reply_id) WHERE reply_id IS NOT NULL;

ALTER TABLE messages ADD COLUMN reply_kind TEXT CHECK (reply_kind IS NULL OR reply_kind IN ('message','people'));
ALTER TABLE messages ADD COLUMN reply_id TEXT;
ALTER TABLE messages ADD COLUMN reply_quote TEXT;
ALTER TABLE messages ADD COLUMN mentions TEXT NOT NULL DEFAULT '[]';
-- a message to Trina waiting in the send queue (migration 482) keeps its quote and mentions until it is sent
ALTER TABLE chat_queued_messages ADD COLUMN reply_kind TEXT CHECK (reply_kind IS NULL OR reply_kind IN ('message','people'));
ALTER TABLE chat_queued_messages ADD COLUMN reply_id TEXT;
ALTER TABLE chat_queued_messages ADD COLUMN mentions TEXT;

CREATE TABLE chat_notify_levels (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('all','mentions','off')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX chat_notify_levels_user ON chat_notify_levels(user_id);
INSERT INTO chat_notify_levels (chat_id, user_id, level, updated_at) SELECT chat_id, user_id, 'off', created_at FROM chat_mutes WHERE true
  ON CONFLICT DO NOTHING;

CREATE TABLE chat_people_notices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK(event_type IN ('chat.message')),
  source_id TEXT NOT NULL REFERENCES chat_people_messages(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  by_user TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('message','answer')),
  created_at TEXT NOT NULL,
  read_at TEXT,
  suppressed INTEGER NOT NULL DEFAULT 0 CHECK(suppressed IN (0,1)),
  quiet INTEGER NOT NULL DEFAULT 0 CHECK(quiet IN (0,1)),
  mention INTEGER NOT NULL DEFAULT 0 CHECK(mention IN (0,1)),
  UNIQUE(user_id, event_type, source_id)
);
CREATE INDEX chat_people_notices_unread ON chat_people_notices(user_id, chat_id, read_at);
CREATE INDEX chat_people_notices_unread_by_chat ON chat_people_notices(chat_id, user_id) WHERE read_at IS NULL AND suppressed = 0;
CREATE INDEX chat_people_notices_source ON chat_people_notices(source_id);
CREATE INDEX chat_people_notices_retention ON chat_people_notices(created_at);

CREATE TABLE chat_people_push_deliveries (
  notification_id TEXT NOT NULL REFERENCES chat_people_notices(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','failed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT NOT NULL,
  lease_until TEXT,
  expires_at TEXT NOT NULL,
  PRIMARY KEY(notification_id,subscription_id)
);
CREATE INDEX chat_people_push_deliveries_due ON chat_people_push_deliveries(state,next_at);

CREATE VIEW chat_notices_all AS
  SELECT id, user_id, event_type, source_id, chat_id, by_user, kind, created_at, read_at, suppressed, quiet, mention, 'answer' AS source_kind FROM chat_message_notices
  UNION ALL
  SELECT id, user_id, event_type, source_id, chat_id, by_user, kind, created_at, read_at, suppressed, quiet, mention, 'people' AS source_kind FROM chat_people_notices;
