-- Editing an artifact through the AI (docs/design/artifacts.md §6.4, §7; decision
-- docs/decisions/20261209-artifacts-ai-edit.md; server/src/artifacts/edit-session.ts).
--   artifact_edit_requests: one row per change someone with edit asked for in the viewer's request box. It is the queue
--     (status 'queued', in created_at order, at most 3 waiting per artifact), the lock (one 'running' per artifact), the
--     record of the limits (counted from these rows, so a restart forgets nothing) and what is kept of the edit session:
--     the request words, the AI's short reply, the version it saved. chat_id / turn_id: the editor's own restricted edit
--     chat and its turn while it runs; the chat is purged once the request ends (turn rows stay, like any purged chat).
--     error: a short reason code when it failed (timeout, no_change, no_ai, gone, stopped, failed).
--     counted: 1 while the request counts toward the limits; 0 when it never got a turn (it failed before its turn
--     started: no AI for the asker, their edit right gone, the turn could not be queued), so it is refunded.
-- Additive only (reader 1): an older build does not know the table and never shows the box.
CREATE TABLE artifact_edit_requests (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES artifact_docs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  request TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed')),
  chat_id TEXT,
  turn_id TEXT,
  base_version INTEGER,
  result_version INTEGER,
  reply TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  counted INTEGER NOT NULL DEFAULT 1 CHECK (counted IN (0, 1))
);
CREATE INDEX artifact_edit_requests_doc ON artifact_edit_requests(doc_id, status, created_at);
CREATE INDEX artifact_edit_requests_user ON artifact_edit_requests(user_id, created_at);
CREATE INDEX artifact_edit_requests_chat ON artifact_edit_requests(chat_id) WHERE chat_id IS NOT NULL;
