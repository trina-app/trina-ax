-- min_compatible_reader: 1
-- Comments on artifacts (docs/design/artifacts.md §11 Phase 2; decision docs/decisions/20261214-artifacts-comments.md;
-- server/src/artifacts/comments.ts).
--   artifact_comments: one row per comment someone who can open the artifact left in its viewer. `version` is the
--     version it was made on (the viewer says "older version" once the artifact has moved on); `page` the slide (or
--     page) index from 0, NULL for the whole artifact; `slot` a content path in that version (slides/2/slots/title,
--     blocks/5, tiles/1), NULL for the whole page; slot_label its name and first words in that version (no picture
--     paths). mentions: the people it names (a JSON array of user ids), kept only
--     when each could open the artifact at send time. resolved_at / resolved_by: resolved by its author or an editor
--     (NULL: open). edit_id: the AI edit request an editor made from it (artifact_edit_requests.id). The comment hangs on
--     the artifact's id, never its path, so a move keeps it; purge and an account's forgotten folder delete it with the
--     artifact's rows (artifacts/file-life.ts). author_id is a plain id, like asked_by.
--   artifact_comment_notices: the Activity row of a mention (artifact.comment_mention, source_id the comment's id).
--     The title, who and the link are read when the notice is read, only while the person still opens the artifact.
--     notification_inbox has a fixed event_type CHECK list and tables are never rebuilt, so it has its own table, as
--     file_share_notices does. No OS push.
-- Additive only (reader 1): an older build does not know the tables.
CREATE TABLE artifact_comments (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES artifact_docs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  page INTEGER,
  slot TEXT,
  slot_label TEXT,
  author_id TEXT NOT NULL,
  body TEXT NOT NULL,
  mentions TEXT NOT NULL DEFAULT '[]',
  resolved_at TEXT,
  resolved_by TEXT,
  edit_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX artifact_comments_doc ON artifact_comments(doc_id, created_at);
CREATE INDEX artifact_comments_author ON artifact_comments(author_id, created_at);
CREATE TABLE artifact_comment_notices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK(event_type IN ('artifact.comment_mention')),
  source_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT,
  suppressed INTEGER NOT NULL DEFAULT 0 CHECK(suppressed IN (0,1)),
  UNIQUE(user_id,event_type,source_id)
);
CREATE INDEX artifact_comment_notices_user_page ON artifact_comment_notices(user_id,suppressed,created_at DESC,id DESC);
CREATE INDEX artifact_comment_notices_retention ON artifact_comment_notices(created_at);
CREATE INDEX artifact_comment_notices_doc ON artifact_comment_notices(doc_id);
-- An AI edit an editor made from a comment ("Apply with AI"): which comment and whose it was, so the edit session tells
-- the AI the words are that person's suggestion (artifacts/edit-session.ts) and the history says "from <name>'s
-- comment". artifact_doc_versions.comment_by: the comment's author for a version such an edit saved (NULL: none). Plain
-- ids, like asked_by.
ALTER TABLE artifact_edit_requests ADD COLUMN comment_id TEXT;
ALTER TABLE artifact_edit_requests ADD COLUMN comment_by TEXT;
ALTER TABLE artifact_doc_versions ADD COLUMN comment_by TEXT;
