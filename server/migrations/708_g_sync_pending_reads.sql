-- Folder sync: a text conflict counts as combined only after that chat's turn read it (server/src/sync/pending.ts
-- combinedRows; review of batch 2026-12-05). read_json: JSON object, conflict path -> the team file's blob id when the
-- turn read chat:sync/<id>/<path> ('' when the team file was gone then). A team file that changed with no such read
-- (someone edited it in Files, another AI) closes the row as a conflict copy instead. Additive only: an older build
-- ignores the column.
ALTER TABLE sync_pending ADD COLUMN read_json TEXT;
ALTER TABLE sync_chat_pending ADD COLUMN read_json TEXT;
