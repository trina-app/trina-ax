-- min_compatible_reader: 1
-- A light play copy of a video sent in a room (server/src/files/play-copy.ts, docs/decisions/20261227-video-play-copy.md):
-- H.264 at most 1920 px and 30 fps, its index first, no metadata, kept beside the original in room storage as
-- <file id>.play.mp4. play_size is its size in bytes; NULL: no play copy (none made yet, none worth keeping, no ffmpeg,
-- a file kept in a team folder). The room's inline read plays it; a download is always the original.
-- Additive only (reader 1): an older build ignores the column and plays the original, as before; the copy file it does
-- not know is set aside by its start check (rooms/files.ts reconcile) like any file without a row.
ALTER TABLE room_files ADD COLUMN play_size INTEGER;
