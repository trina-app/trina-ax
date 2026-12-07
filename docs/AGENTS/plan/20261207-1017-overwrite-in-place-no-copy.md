# An AI remake of an existing file is a new version of it, not a copy

- Date (UTC): 2026-12-07 10:17
- Branch: `fix/overwrite-in-place-no-copy`
- Status: done
- Where: server/src/tools/make-file.ts (placeProduced). Why: the one place every AI-made file goes into a team folder.
- Version impact: patch: a bug fix in how the AI saves over an existing file; no API or data change.

## Goal

12-03, v0.35.0, a shared project chat: "edit the HTML quote and export its PDF again". make_file saved the PDF next
to the existing one ("quote (2).pdf"), and then the AI asked "휴지통으로 옮길까요?" to clean up the copy. A person who
may edit a file expects the remake to replace it, with the old content in its version history, as Claude Code writes a
file.

Cause: placeProduced replaces an existing file only when this chat's AI read that exact version
(`readHashes`). An AI that re-exports a document reads its source (the HTML), never the old output (the PDF). In a
shared chat person B never has person A's reads either. Every unread existing file therefore became "name (2).ext".
The same rule covers every tool that goes through placeProduced: make_file (pdf, docx, pptx, xlsx, hwpx, png),
save_work_file / copy_files out of chat:work (the document skills' route), the PDF tools, edit_office, edit_hwp,
comment_docx, resize_images, query_data's save_as.

## Scope

In:
- placeProduced: an existing regular file at the target that this chat has not read is replaced in place, its old
  bytes kept as a version (action `update`), when the AI made the new file (not `fetched` bytes, and not a
  `thisAnswerOnly` save of a new thing unless the tool says it re-exports: save_work_file / copy_files from the work
  folder, query_data).
- One ask before the write when the file's current content was last written by someone else (or by nobody we know of):
  "'quote.pdf' was last changed by Mina. The AI wants to replace it with a new version. Its current content stays in
  its version history. Replace it?" Yes replaces; no saves nothing and tells the AI. Nobody to ask (a scheduled run,
  a call outside a chat): kept both, as before.
- A file that changed while the card waited, or that the AI read and that changed since: unchanged behaviour (the
  edit-at-the-same-time copy).
Out:
- copy_files between team folders, save_url, room files, unzip and other saves of a new thing: unchanged.
- `write` (text) still needs a read first, like Claude Code.

## Steps

1. Plan (this file).
2. placeProduced: the unread-replace decision with the ask (async, before the synchronous place section), the
   version kept as for a read file.
3. `replaceUnread` for workToTeam and query_data; workToTeam passes the turn's person.
4. Unit tests: own unread file replaced with a version; someone else's file asks once, yes replaces, no saves nothing;
   no person to ask keeps both; fetched / save-of-a-new-thing keep both.
5. Decision file, changes/ note, typecheck, check:prepush, unit tests.

## Decisions

docs/decisions/20261207-ai-remake-replaces-unread-file.md. Changes the "never read: a conflict copy" line of
docs/decisions/20261118-read-state-for-the-chat.md and QA 12-04 NEW-A-6's "(2)" for AI-made files.

## Risks

- Replacing a file the AI never saw could lose someone's edits: the old bytes always go to the version history, and a
  file someone else wrote last asks first.
- The card text in six languages.

## Tests

tests/unit/ai-remake-replaces.test.ts; existing c-tools and security conflict-copy tests keep passing.

## Result

placeProduced asks tools/replace-unread.ts after the content check: an unread existing file is replaced as a
new version (own file: no card; someone else's: one card; nobody to ask: both kept, as before). Reproduced with the
HTML->PDF path (tests/unit/c-make-file-html-pdf.test.ts) and every format (tests/unit/ai-remake-replaces.test.ts:
failed on origin/dev, pass here). docs/ASKS.md `files.replace.others`. b-chat-read-state's "never read: a copy" line
now expects a replace.
