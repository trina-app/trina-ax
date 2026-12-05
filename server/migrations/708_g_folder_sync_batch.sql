-- Folder sync: a text conflict counts as combined only after that chat's turn read it (server/src/sync/pending.ts
-- combinedRows; review of batch 2026-12-05). read_json: JSON object, conflict path -> the team file's blob id when the
-- turn read chat:sync/<id>/<path> ('' when the team file was gone then). A team file that changed with no such read
-- (someone edited it in Files, another AI) closes the row as a conflict copy instead. Additive only: an older build
-- ignores the column.
ALTER TABLE sync_pending ADD COLUMN read_json TEXT;
ALTER TABLE sync_chat_pending ADD COLUMN read_json TEXT;

-- A chat's own synced folder (sync_chat_roots, 705) is purged like a project's (server/src/sync/rewrite.ts): when content
-- was last removed from its history, and the paths that left it (as 707 added to sync_roots).
ALTER TABLE sync_chat_roots ADD COLUMN purged_at TEXT;
ALTER TABLE sync_chat_roots ADD COLUMN purged_paths TEXT;

-- The web on a computer: the AI says once per chat that the desktop app could run heavy work (chat/folder-sync-turn.ts
-- appHintOnce): the turn that got it, so the line is not on every turn.
CREATE TABLE sync_app_hints (
  chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  turn_id TEXT,
  at TEXT NOT NULL
);
