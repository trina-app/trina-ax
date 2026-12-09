-- Who may read a version's request words (docs/decisions/20261209-artifacts-viewer.md; artifacts/store.ts
-- requestScopeAt, requestVisible), decided when the version is saved from the chat it was asked in, never looked up
-- again at read time (a purged confidential chat or a missing turn must not make the words visible):
--   asker    asked in a confidential chat, or with no chat to tell: only the person who asked
--   creator  asked in the artifact's source chat: the asker and the artifact's creator
--   all      asked anywhere else (another person's edit): everyone who can open the artifact
-- NULL (rows saved before this column, or an older build): the asker only. Additive: an older build ignores it.
ALTER TABLE artifact_doc_versions ADD COLUMN request_scope TEXT CHECK (request_scope IS NULL OR request_scope IN ('asker','creator','all'));
