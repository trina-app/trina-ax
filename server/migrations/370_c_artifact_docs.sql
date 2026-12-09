-- Artifacts (docs/design/artifacts.md §3.1, §3.2; decision docs/decisions/20261209-artifacts-content-model.md): an
-- artifact made from a template is a Drive file (.tslides, .tdoc, .tboard) whose JSON is its content. These two tables
-- keep what the file cannot (server/src/artifacts/store.ts).
--   artifact_docs: one row per artifact. `id` is its link id (/a/<id>, a later PR), random like file_shares.id. `path`
--     is the file's current path, rewritten by a move in the same step as file_versions.path and file_shares.path
--     (team-files/service.ts, artifacts/file-life.ts); ino / dev and birth_ms (the file's birth time, where the file
--     system has one: an inode number reused after a delete is a new birth) pin the row to the file as last written by
--     the tool (a different file at the path never opens as this artifact). state: 'live', 'trashed' while the file waits in the
--     trash (trash_id), 'dead' once another file took the path; purged with the trash item. kind and template (id and version)
--     never change for the artifact's life. source_chat_id: the chat it was made in, shown to its creator only (§6.4).
--     confidential: made in a confidential chat (§6.3). share_id: its file_shares row once it is shared (PR 7).
--     thumb_version: the version its thumbnail was made from (PR 6). created_by and asked_by are plain ids, like
--     file_shares.created_by: the artifact is its file, which stays with the team when the person leaves.
--   artifact_doc_versions: one row per saved version. `version` counts from 1 per artifact; sha256 is the content that
--     version wrote, so its bytes are the file (the newest) or the file_versions row with that hash (older ones, kept
--     by the normal file-version rules). asked_by and request (≤ 500 characters) say who asked for what;
--     restored_from is the version a restore copied.
-- Additive only: an older build does not know the tables, and the files stay ordinary files for it.
CREATE TABLE artifact_docs (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  ino INTEGER,
  dev INTEGER,
  birth_ms REAL,
  kind TEXT NOT NULL CHECK (kind IN ('slides','document','dashboard')),
  template_id TEXT NOT NULL,
  template_version INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  source_chat_id TEXT,
  confidential INTEGER NOT NULL DEFAULT 0,
  share_id TEXT,
  thumb_version INTEGER,
  state TEXT NOT NULL DEFAULT 'live' CHECK (state IN ('live','trashed','dead')),
  trash_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX artifact_docs_path ON artifact_docs(path);
CREATE INDEX artifact_docs_creator ON artifact_docs(created_by);
CREATE INDEX artifact_docs_trash ON artifact_docs(trash_id) WHERE trash_id IS NOT NULL;
CREATE TABLE artifact_doc_versions (
  doc_id TEXT NOT NULL REFERENCES artifact_docs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  asked_by TEXT,
  request TEXT,
  restored_from INTEGER,
  turn_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (doc_id, version)
);
