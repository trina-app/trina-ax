-- Component B: a room message's files in the order they were attached (docs/decisions/20261201-room-attachments-layout.md).
-- A file's row is written when its upload finishes, and uploads run side by side, so created_at is the finish order: a
-- big file attached second came back last. position is the file's place in the message's fileIds (0, 1, 2, …), set when
-- the message is sent (rooms/service.ts send); every read of one message's files orders by it first. NULL for files sent
-- before this, which keep their old order (created_at, id). Server-internal: never in the API. Additive only.
ALTER TABLE room_files ADD COLUMN position INTEGER;
