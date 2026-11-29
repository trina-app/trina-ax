# Room video and audio for the AI; Word and PowerPoint editing for guests

- Date (UTC): 2026-11-29 13:02
- Branch: `fix/room-media-guest-office`
- Status: done
- Where: server/src/chat (room-tools.ts, guest-tools.ts), shared/src/tools.ts. Why: both are AI tool limits of the
  core (chat, files, rooms), see docs/REPOSITORY-RULES.md
- Version impact: patch (two self-limits lifted inside existing tools, no new tool, no migration, no new UI)

## Goal

Self-limit audit, items the owner approved:

- C. The AI reads a video or audio file sent in a chat (chat_file, frames and a timed transcript), but room_file said
  "video and audio sent in a room cannot be read here". A recording posted in a team chat room should be read the same
  way, for the same people who may open it in the room.
- E. A guest's AI can change Hangul files (edit_hwp) and PDFs (edit_pdf, stamp_pdf, …) but not Word, Excel or
  PowerPoint files (edit_office) nor add comments to a Word file (comment_docx). Give guests those two tools on the
  same terms: only files the guest may open and write under the folder policy.

## Scope

In:
- room_file: a video or audio file goes through the team-file read path (FileService.read readMedia), as chat_file does:
  the room file bound through ToolCtx.sharedChild under a `.system/` name no team path reaches, every open (first, at
  the media slot, before each new transcript piece, before delivery, at the socket's drain) checks the room again
  (RoomFiles.open: in the room now, message visible and not deleted, not held by the safety check, same bytes; for a
  project room's audience, every one of them may open it). `time`, `frames`, `transcript` added to RoomFileInput.
  The read's own bookkeeping is kept apart (files/apart.ts); the room joins the read scope as before.
- The app connector for AI apps (connectors/remote-mcp/rooms.ts) keeps its room_file without media (no new arguments).
- GUEST_TURN_TOOLS gets `edit_office` and `comment_docx`; the read/write checks are the folder policy of the guest, as
  for edit_hwp (same chatSource, placeProduced, guest write limits).

Out: media through the AI-app connector; anything else in the audit.

## Steps

1. room_file media branch in chat/room-tools.ts (readRoomMedia), RoomFileInput media arguments, descriptions.
2. guest-tools.ts: the two tools; binaryWriteHint wording; tool-list tests.
3. Tests: tests/unit/room-file-media.test.ts (frames reach the AI; a non-member, a removed member, a deleted message, a
   held file: nothing; access changed mid-read); guest tool set includes edit_office/comment_docx and a guest cannot
   edit a file outside their place. Engine prompt pins regenerated.
4. changes/room-media-guest-office.md; decision file.

## Decisions

- docs/decisions/20261129-room-media-guest-office.md: room media read through the team read path; guests get
  edit_office and comment_docx (lifts "Left for later: guests" of docs/decisions/20261118-office-edit-in-place.md).

## Risks

- Security: room media must not be readable by anyone who cannot open the file in the room; the binding re-runs the
  room checks on every open. Guests: edit_office/comment_docx authorize read and write through the guest's principal
  (the folder policy: only their project / place), and picture sources (insert/replace_picture) through the same
  authorize; output counts against the guest write limits (50 MB / 200 files a turn). No migration.
- Tool schema change: engine prompt pin fixtures change.

## Tests

`bun run typecheck`, `bun run check:prepush`, area unit tests (room-file-pdf, room-file-media, b-chat-files-read-save,
media-read, guest tests, c-tools, i-wiring, edit-office tests), tests/security permission-matrix.

## Result

Built as planned. room_file (chat/room-tools.ts readRoomMedia) reads a room recording through FileService.read with
the room file bound as a sharedChild whose every open runs the room checks again; a binding that fails mid-read says
"Access changed". RoomFileInput takes time, frames and transcript; the AI-app connector strips them and keeps the name
only. GUEST_TURN_TOOLS has edit_office and comment_docx. Tests: tests/unit/room-file-media.test.ts, a guest case in
tests/unit/c-edit-office-tool.test.ts, tests/unit/b-guests-turn.test.ts; engine prompt pins re-recorded. The PR link is
in the pull request.
