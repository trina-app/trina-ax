-- Messages a person sent while an answer runs wait on the server, per person and chat, and the server sends them when
-- the answer ends (server/src/chat/send-queue.ts, docs/decisions/20261207-server-send-queue.md). Only the author ever
-- reads their text. Additive only: an older build ignores both tables (its pages keep their own browser queue).
CREATE TABLE chat_queued_messages (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  -- the client's id (uuidv7): a second add with the same id is the same message
  id TEXT NOT NULL,
  content TEXT NOT NULL,
  -- the attachments as the server resolved them for the author (JSON Attachment[]), never the client's copy
  attachments TEXT NOT NULL DEFAULT '[]',
  lead TEXT,
  -- JSON QueuedProvenance; NULL: typed
  provenance TEXT,
  -- the end of the conversation its sender saw (SendMessageBody.after)
  after_id TEXT,
  time_zone TEXT,
  seq INTEGER NOT NULL,
  -- 1: from a browser's old stored queue (an upload), never sent by itself, only by "Send now"
  held INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, user_id, id)
);
CREATE INDEX chat_queued_messages_user ON chat_queued_messages(user_id);

-- One row per person and chat with waiting messages: the place in line, the pause, the Stop that sends them.
CREATE TABLE chat_queued_state (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  -- when they started waiting (shared chats: first queued, first sent)
  since TEXT NOT NULL,
  -- 'stopped' | 'error' | 'away' | NULL
  paused TEXT,
  error TEXT,
  -- the answer this person stopped with "send what waits" (queue/stop-sends)
  stop_turn TEXT,
  -- the session and window that queued last (the send goes as that app; browser tools to that window while it is theirs)
  session_id TEXT,
  client_kind TEXT,
  window_id TEXT,
  -- ms since the epoch: an edit in progress holds their messages until then
  editing_until INTEGER,
  -- the send on its way: its clientMessageId and the ids of the messages it takes (JSON), kept until it is done, so a
  -- send tried again after a restart is the same message (the server answers a repeated id with the first result), and
  -- those messages cannot be edited or taken back meanwhile
  sending_id TEXT,
  sending_ids TEXT,
  PRIMARY KEY (chat_id, user_id)
);
