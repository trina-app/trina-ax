-- Folder sync (docs/decisions/20261202-folder-sync.md; plan docs/AGENTS/plan/20261202-0756-terminal-project-git.md,
-- "Server"; code server/src/sync/). One hidden git repo per synced folder at <team>/.system/git/<id>.git. Additive only.
--
-- sync_roots: one synced folder. Keyed by id, never by path: a project's folder (kind 'project') or a folder inside it
-- (kind 'folder', folders.id: the row follows moves and trash restores). The path is read from the project or the
-- folders row at each call. head is only a cache of refs/heads/main (the repo's refs are the truth). bytes: the repo's
-- size when last measured. purge_due: (path, sha256) pairs to drop from history (a later version).
CREATE TABLE sync_roots (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('project', 'folder')),
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id TEXT,
  mode TEXT NOT NULL DEFAULT 'trina' CHECK (mode IN ('trina')),
  linked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  head TEXT,
  bytes INTEGER NOT NULL DEFAULT 0,
  purge_due TEXT,
  created_at TEXT NOT NULL,
  CHECK ((kind = 'project') = (folder_id IS NULL))
);
CREATE UNIQUE INDEX sync_roots_place ON sync_roots(project_id, COALESCE(folder_id, ''));

-- A computer's send whose text conflicts wait for the AI to combine them (a later version): its commit is kept at
-- ref (refs/pending/<id>) until done_at.
CREATE TABLE sync_pending (
  id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL REFERENCES sync_roots(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  chat_id TEXT,
  turn_id TEXT,
  ref TEXT NOT NULL,
  conflicts_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  done_at TEXT
);
CREATE INDEX sync_pending_open ON sync_pending(root_id, done_at);

-- Journal first: a row is written before a send's file writes. from_commit is main before, intended_commit the commit
-- main moves to when every write is done; writes_json lists each write (path and the sha256 it must end with, or a
-- delete). Start-up finishes or rolls back each row not in state 'done' or 'rolled_back' (server/src/sync/journal.ts).
CREATE TABLE sync_journal (
  id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL REFERENCES sync_roots(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  from_commit TEXT,
  intended_commit TEXT NOT NULL,
  writes_json TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'done', 'rolled_back')),
  created_at TEXT NOT NULL
);
CREATE INDEX sync_journal_open ON sync_journal(state);

-- A history rewrite (a later version) maps each old commit to its new one, so a computer's base still counts.
CREATE TABLE sync_idmap (
  root_id TEXT NOT NULL REFERENCES sync_roots(id) ON DELETE CASCADE,
  old_commit TEXT NOT NULL,
  new_commit TEXT NOT NULL,
  PRIMARY KEY (root_id, old_commit)
);
