-- min_compatible_reader: 1
-- Artifacts shared with view or edit (docs/design/artifacts.md §6.1; decision docs/decisions/20261209-artifacts-share.md;
-- server/src/files/shares.ts, server/src/artifacts/store.ts openDoc).
--   file_share_grants.edit: 1 lets the person or group the grant reaches change the artifact (restore now, ask the AI to
--     edit in a later PR), besides viewing it. Allowed only on a live artifact file (an artifact_docs row at the share's
--     path); a plain file's grants stay view only. The CHECK on `role` stays as it is (migrations are additive).
-- Additive only (reader 1): an older build ignores the column and reads every grant as view, which only narrows access.
ALTER TABLE file_share_grants ADD COLUMN edit INTEGER NOT NULL DEFAULT 0 CHECK (edit IN (0, 1));
