-- Folder sync for chats with no project (docs/decisions/20261205-folder-sync-solo.md; plan
-- docs/AGENTS/plan/20261205-1012-folder-sync-solo.md). Additive only: sync_roots (704) keeps project_id NOT NULL and a
-- fixed kind CHECK, and tables are never rebuilt, so a chat's synced folder has tables of its own with the same columns.
-- The code picks the tables by the root (server/src/sync/tables.ts).
--
-- sync_chat_roots: the synced folder of one chat with no project. folder_id is its folders row (it follows moves and
-- trash restores: users/<me>/Synced/<title> while the chat is its creator's alone, shared/<title> once shared by name).
-- chat_id has no foreign key on purpose: when the chat is gone (its creator's account deleted, the chat purged) the
-- folder and its history stay with the team, and no chat manages its access any more.
CREATE TABLE sync_chat_roots (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'trina',
  linked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  head TEXT,
  bytes INTEGER NOT NULL DEFAULT 0,
  purge_due TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX sync_chat_roots_chat ON sync_chat_roots(chat_id);
CREATE INDEX sync_chat_roots_folder ON sync_chat_roots(folder_id);

-- The same three tables as 704's, for chat roots.
CREATE TABLE sync_chat_pending (
  id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL REFERENCES sync_chat_roots(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  chat_id TEXT,
  turn_id TEXT,
  ref TEXT NOT NULL,
  conflicts_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  done_at TEXT
);
CREATE INDEX sync_chat_pending_open ON sync_chat_pending(root_id, done_at);

CREATE TABLE sync_chat_journal (
  id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL REFERENCES sync_chat_roots(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  from_commit TEXT,
  intended_commit TEXT NOT NULL,
  writes_json TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'done', 'rolled_back')),
  created_at TEXT NOT NULL
);
CREATE INDEX sync_chat_journal_open ON sync_chat_journal(state);

CREATE TABLE sync_chat_idmap (
  root_id TEXT NOT NULL REFERENCES sync_chat_roots(id) ON DELETE CASCADE,
  old_commit TEXT NOT NULL,
  new_commit TEXT NOT NULL,
  PRIMARY KEY (root_id, old_commit)
);

-- The chat's lines about its synced folder between its messages (chat_audience_events has a fixed kind CHECK list):
-- kind 'moved' ("Sharing this chat moved {actor}'s synced folder to {place}") and 'restored' ("{actor} restored the
-- folder to {time}": detail holds that point's time). folder_id: the folder as it is now (its path read when shown).
-- Deleted with the chat.
CREATE TABLE chat_folder_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX chat_folder_events_chat ON chat_folder_events(chat_id, at);
