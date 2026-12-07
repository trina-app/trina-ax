# An AI remake of an existing file is a new version of it, not a copy

- Date: 2026-12-07
- Status: accepted
- Supersedes: the "make_file ... never read: a conflict copy as before" line of
  [20261118-read-state-for-the-chat](20261118-read-state-for-the-chat.md), and QA 12-04 NEW-A-6's "name (2).ext" for
  files the AI makes (it stays for saves of a new thing)
- Branch: fix/overwrite-in-place-no-copy (owner bug report, 12-03, v0.35.0)

- **Ask:** in a shared project chat the AI edited an HTML quote and exported its PDF again. The PDF went next to the
  old one as a copy, and then the AI asked "휴지통으로 옮길까요?" to clean the copy up. Expected: saving over a file the
  person may edit updates it in place, with version history, as Claude Code writes a file; when that needs consent,
  one ask before the write, never a copy and then a cleanup card.
- **Cause:** placeProduced replaced an existing file only when this chat's AI had read that exact version. A remake
  reads its source (the HTML, the Markdown, the data), never the old output, and in a shared chat one person never has
  another's reads, so every remake became "name (2).ext".
- **Rule:** a file the AI made (make_file in every format, the PDF tools, edit_office, edit_hwp, comment_docx,
  resize_images, save_work_file / copy_files out of the work folder, query_data's save_as, the demo banner's banner.json) over an existing regular
  file this chat never read replaces it in place: the old bytes become a version in its history, the event is an
  `update` (tools/replace-unread.ts, make-file.ts placeProduced).
  - The file's current content was last written by this person (or their AI): no card, also in their own scheduled
    run (the file is theirs and its old content is a version). A skill's file is never replaced unread: both kept, as before.
  - Written by someone else, or by nobody the file events know: one card before the write, naming the file and the
    person: "'quote.pdf' was last changed by Mina. The AI wants to replace it with a new version. Its current content
    stays in its version history. Replace it?" Yes replaces; no (or no answer) saves nothing and the AI is told to ask
    about another name. The card comes after the file's own content check, so a yes is not followed by a refusal of
    the file itself. Who wrote it is read from the file events (create, update, upload, restore) by the content's
    sha256; a file that arrived by a move or a copy is named "someone else".
  - Someone else's file and nobody to ask (a scheduled run, a call outside a chat): both kept, as before.
  - The file changed while the card waited, or the AI read it and it changed since: the copy, as before (a real edit
    at the same time).
- **Unchanged:** files from outside (`fetched`: downloads, room and connector files, mail attachments) and saves of a
  new thing (save_url, unzip, generated video, a chat file saved to the team): they keep both. `write` still needs a
  read, as in Claude Code. Write access is checked as always; the wider-audience card (confirmWidening) still asks
  when the output's folder is wider than the sources.
- **Why:** the version history makes a replace undoable, so a copy protects nothing a version does not, and the copy
  made the AI clean up after itself with a trash card. Another person's file still gets one clear ask.
- **Tests:** tests/unit/ai-remake-replaces.test.ts.
- **Version impact:** patch (a bug fix in how a remade file is saved).
