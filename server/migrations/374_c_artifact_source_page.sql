-- Free-form artifacts as Drive artifacts (docs/design/artifacts.md §4.4, PR 13; decision
-- docs/decisions/20261209-artifacts-freeform.md; server/src/artifacts/page.ts, store.ts).
--   artifact_docs.source_artifact: the chat page a free-form artifact was saved from by "Drive에 저장" in the chat panel
--     (`<chat id>/<key>`), so saving the same page again opens the artifact already made instead of a second one.
--     NULL for everything else. A page artifact's row keeps kind 'document' with template_id 'page' (the kind CHECK is
--     not rebuilt: migrations are additive); the code reads it as kind 'page'.
-- Additive only (reader 1): an older build ignores the column; it sees a page as a document whose template it does not
-- have (no pages, no change), which only narrows what it does.
ALTER TABLE artifact_docs ADD COLUMN source_artifact TEXT;
CREATE INDEX artifact_docs_source_artifact ON artifact_docs(source_artifact) WHERE source_artifact IS NOT NULL;
