# The AI reads room recordings as it reads chat recordings; guests get edit_office and comment_docx

- Date: 2026-11-29
- Status: accepted
- Supersedes: "Left for later: … guests" of [20261118-office-edit-in-place.md](20261118-office-edit-in-place.md) (the
  rest of that decision stands)
- Branch: fix/room-media-guest-office (the owner, self-limit audit items C and E; plan
  [20261129-1302-room-media-guest-office](../AGENTS/plan/20261129-1302-room-media-guest-office.md))

- **Ask (C):** a video or audio file uploaded in a chat is read by the AI (frames and a timed transcript), one posted in
  a room was not ("video and audio sent in a room cannot be read here"). Read it the same way, for exactly the people
  who may open it in the room.
- **Rule (C):** room_file in a chat turn (the person's own chat, a shared chat, a project's shared chat) reads a
  recording through the team read path (`FileService.read` → readMedia), the room file bound through
  `ToolCtx.sharedChild` under a `.system/room-files/…` name no team path reaches, as chat_file binds a chat's file. Every
  open of the read (the first, after the media slot, before each new transcript piece, before delivery, at the
  socket's drain) runs the room checks again: the account on, a member now, the message visible and not deleted (for a
  shared AI chat: every one of its audience, a project file they may all open), not on the safety check's list, the
  same bytes. The read's limits are the team read's (1 GB, the media slot, the speech switch and provider, a
  confidential chat's rule for outside speech services, the picture switch, the turn's image budget). Its own
  bookkeeping is kept apart (files/apart.ts); the room joins the read scope as for any room file; the audit line names
  no file. `time`, `frames` and `transcript` are room_file arguments. The app connector for AI apps keeps the name only
  (its schema has no media arguments).
- **Ask (E):** guests can change Hangul (edit_hwp) and PDF files (edit_pdf, stamp_pdf, …) but not Word, Excel or
  PowerPoint files.
- **Rule (E):** `edit_office` and `comment_docx` are guest turn tools (chat/guest-tools.ts). Same terms as edit_hwp: the
  file, every picture it takes (insert_picture, replace_picture) and the output are authorized with the guest's own
  principal under the folder policy (their project or place only; a file elsewhere reads as not there), read first,
  never under skills/, the wider-audience card, the guest's write limits per answer (50 MB, 200 files), the office
  worker's isolation. Nothing is reachable that edit_hwp does not already reach (it uses edit_office's chatSource and
  the same placeProduced).
- **Tests:** `tests/unit/room-file-media.test.ts`, `tests/unit/c-edit-office-tool.test.ts` (guest case),
  `tests/unit/b-guests-turn.test.ts`.
- **Version impact:** patch (two limits lifted inside existing tools; no new tool, no migration).
