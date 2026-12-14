-- Direct text editing of a document artifact (docs/design/artifacts.md §11 phase 2; decision
-- docs/decisions/20261214-artifacts-direct-edit.md; server/src/artifacts/direct-edit.ts).
--   artifact_doc_versions.direct: 1 for a version a person saved by typing in the viewer's edit mode (no AI turn, no
--     request words), so the history says "직접 수정 · <name>" and the per-person save limits count these rows.
--     0 for every other version (made or changed by the AI, restored, copied).
-- Additive only (reader 1): an older build ignores the column and shows such a version as "<name>" with no request.
ALTER TABLE artifact_doc_versions ADD COLUMN direct INTEGER NOT NULL DEFAULT 0 CHECK (direct IN (0, 1));
CREATE INDEX artifact_doc_versions_direct ON artifact_doc_versions(asked_by, created_at) WHERE direct = 1;
