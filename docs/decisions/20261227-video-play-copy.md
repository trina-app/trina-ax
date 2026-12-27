# A video sent in a room plays from a light copy; a download is the original

- Date: 2026-12-27
- Status: accepted
- Supersedes: none
- Branch: feat/video-play-copy (the owner: a 5 s phone screen recording spun for 10-50 s on a slow connection)

- **Ask:** a 5 s iPhone screen recording (HEVC, 1260×2736, 14.4 Mbit/s, 9.6 MB, its index at the end) sent in a room
  spun for 10-50 s before it played at 0.2-0.3 MB/s. Range and streaming already worked; the bytes were too many.
  Moving the index to the front alone did not help enough.
- **Rule:** after a video is kept in room storage, the server makes one play copy in the background
  (`server/src/files/play-copy.ts`): H.264 High + AAC, at most 30 fps, the long side at most 1920 px, CRF 23,
  `+faststart`, `-map_metadata -1`, and a poster frame that becomes the file's thumbnail (its width and height filled
  when missing). It is kept as `<file id>.play.mp4` beside the original (`room_files.play_size`, migration 713) only
  when it is at most 90 % of the original's size. The room's inline read (`GET /api/rooms/:id/files/:fileId`) plays the
  copy, after exactly the checks of the original (`rooms/files.ts open`); `download=1`, the AI's reads, "Save to team
  folder" and every other use get the original. Every path that deletes a room file's bytes deletes the copy with its
  thumbnails; a start's check sets aside a copy without its row like any other file.
- **Rule, metadata:** the place a video was recorded, the camera and every other tag are stripped from the play copy
  only. The original stays byte for byte as sent (it is what a download gives), as the team's record.
- **Rule, cost:** a converter run like the AI's media reads (`tools/isolate.ts` runIsolated, the same input
  allow-lists), below interactive work, 2 threads, 1.5 GB memory, a time limit of 3× the length plus a minute, one
  conversion at a time, none for a video over 2 hours, and none unless three times the video plus 1 GB is free where
  the work folder and room storage are (its input copy, the copy, the copy on its way in). Its work folder is a media
  one (`vid-*`), removed at the next start when a stop interrupted it. Measured on the QA server: a 322 KB copy of the 9.6 MB
  recording in about 7 s.
- **Rule, failures:** no ffmpeg (an office Mac), a failed conversion or a copy that is not smaller: the original
  alone, as before. Without a copy the poster is kept only for an H.264 original: with a poster the room's frame loads
  nothing until a click, so a video the browser cannot decode would no longer turn into its file chip. A conversion a stop interrupted is not made again (its half copy is a `.moving` file the start's
  check removes); the original plays.
- **Left out:** chat (AI) attachments, videos kept in a team folder (a project's or department's room), team files in
  Files, and videos sent before this change (no backfill).
- **Version impact:** minor (a new behaviour and an additive migration).
