# A light play copy of a video sent in a room

- Date (UTC): 2026-12-27 16:33
- Branch: `feat/video-play-copy`
- Status: done
- Where: server/src/rooms, server/src/files, web/src/components/rooms. Why: room files and their read route are core
  (docs/REPOSITORY-RULES.md)
- Version impact: minor, a new behaviour (room videos play from a smaller copy) and an additive migration

## Goal

A 5 s phone screen recording (HEVC, 1260×2736, 14 Mbit/s, about 10 MB, its index at the end) sent in a room spun for
10–50 s before it played on a slow connection (0.2–0.3 MB/s). Streaming and Range already work; the bytes are simply too
many. After a video is kept in room storage the server makes a play copy in the background (H.264 + AAC, at most 30 fps
and 1920 px on the long side, CRF 23, index first). The room's inline read plays that copy; a download is always the
original. Measured on the QA server: a 322 KB copy in about 7 s with 2 threads.

## Scope

In:
- rooms/files.ts: after create() keeps a video in room storage, queue one background conversion (one at a time, low
  priority, 2 threads, a time limit of about 3× the length plus a margin, the converters' isolation, tools/isolate.ts).
  The copy is kept only when it is smaller than the original; no ffmpeg, a failure or a larger copy keeps the original
  alone. A poster frame becomes the file's thumbnail; width and height are filled from the probe.
- Migration 713: `room_files.play_size` (NULL: no play copy).
- GET /api/rooms/:id/files/:fileId: an inline read of a video with a play copy streams the copy (same checks as now,
  run first; its own ETag); `download=1` always the original. Every delete path removes the copy with the thumbnails.
- Web: RoomVideo uses the server's poster when there is one and then fetches nothing until played.

Out (later):
- Chat (AI) attachments (uploads/attachments.ts): a different store and route; the room is where people play videos.
- Videos kept in a team folder (a project's or a department's room: room_file_refs) and team files in Files.
- Videos sent before this change (no backfill), and conversions a restart interrupted: they are skipped (the original
  plays as before). The half-written copy is a `.moving` file reconcile() already removes at start.

## Steps

1. Plan (this file).
2. Migration 713 and FileRow.play_size.
3. files/play-copy.ts: probe, convert, poster, with media.ts's input allow-lists.
4. rooms/files.ts queue + open(play) + delete/reconcile/move paths; route uses it.
5. Web poster.
6. Tests, changes/video-play-copy.md, decision file.

## Decisions

docs/decisions/20261227-video-play-copy.md: the play copy has no metadata (no place, no camera); the original is kept
as sent and is what a download gives.

## Risks

- Migration number: check origin/dev's highest right before the commit (712 now).
- Permissions: the copy is only reached through open(), after readable()'s checks; never a path of its own.
- CPU on small servers: one conversion at a time, nice/taskpolicy, 2 threads, a time limit.
- A browser mid-playback when the copy appears: the next range has another ETag; the player may restart. Rare (seconds
  after the upload).

## Tests

`bun run typecheck`, `bun run check:prepush`, the rooms and migrations unit tests, a new tests/unit/room-video-play-copy.test.ts
(real ffmpeg when present, skipped when not).

## Result

Built as planned: files/play-copy.ts (probe, poster, encode in the converters' isolation), rooms/files.ts queuePlayCopy
(one at a time, skipped on restart), open(…, { play }) for the inline read, the copy removed with the thumbnails on every
delete path and by file-moves, reconcile() treating `<id>.play.mp4` as the row's side file, migration 713, the web poster
with preload none. A conversion interrupted by a stop is skipped, not resumed. Tests: tests/unit/room-video-play-copy.test.ts,
web/test/unit/room-video-frame.test.tsx.
