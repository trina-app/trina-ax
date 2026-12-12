# "이 채팅의 파일": a compact, searchable list built from the shared list row

- Date (UTC): 2026-12-12 00:10
- Branch: `feat/chat-files-drive-list`
- Status: done
- Where: web/src/components/chat/WorkCard.tsx (WorkFilesSheet). Why: the owner found the whole-list dialog too long
  ("이 길다란 ui가 별론데?"): 141 two-line rows, each with the same "트리나" under the name.
- Version impact: patch (a UI change to one dialog, no API or data change)

## Goal

The dialog that lists every file of a chat (the work card's "모두 보기", a phone group chat's ⋯ "이 채팅의 파일 (N)")
reads like the file lists elsewhere in the app: one line per file, the newest first, a search field when the list is
long, and "폴더에서 보기" always in reach.

## Cut first (what goes)

- The second line under every name (who made it): "트리나" on nearly every row said nothing. Only a file someone else
  sent says who, as a short name at the row's end beside the date; my own files and Trina's say nothing.
- The per-row tooltip "name · 트리나".
- The dialog's own row markup (WorkFiles' `list` mode): the rows become the app's shared `ListRow`
  (components/list/List.tsx, the row Drive's trash list and the side panels use) with Drive's type icon.
- "폴더에서 보기" at the end of 141 rows: it moves to the title row beside × (owner 12-12: "맨 아래 폴더 보기가 있는것도 좀 불편한듯"), on a phone too; no footer.

## Scope

In:
- WorkFilesSheet: `ListRow` rows (type icon, name, date at the end; a short author name only when it is another person),
  newest first by when the file came into the chat.
- A name search field at the top (sticky) when there are more than 10 files: Drive's own search field, moved out of
  pages/Files.tsx into a shared `FileSearchField` (components/FileContentSearch.tsx) that both use. A match is
  highlighted with Drive's `Highlighted`. Nothing matching: one line saying so.
- "폴더에서 보기 ›" in the title row (a new optional `headerEnd` slot of the shared Modal), computer and phone.
- A wider dialog on a computer (640 px, the dialog the comments' "이 채팅의 댓글" also is); on a phone the sheet keeps its
  full height while searching (it does not jump as the list shrinks).
- Rows open the file exactly as before (the preview beside the chat / the team file).
Out:
- Type filter chips: Drive has none (its grid groups by kind), so none are invented here.
- The work card's rows become the same one-line row (WorkFileRow; coordinator 12-12, so card and dialog match).
- The data: still the same viewer-visible list (#1406 `workFiles`); nothing more is read, nothing more is hidden.

## Steps

1. Export Drive's type icon from components/files/FileGrid.tsx (`FileTypeIcon`), the search field from Files.tsx
   (`FileSearchField`).
2. WorkFilesSheet: rows, search, the folder link in the title row (Modal `headerEnd`), width.
3. i18n: placeholder and "no match" line in en, ko, ja, zh, es, id.
4. Tests: web unit guard (the sheet uses ListRow, FileTypeIcon, FileSearchField; no second line), e2e with 141 seeded
   files at 1440 and 390 (search, open preview, no repeated "트리나"), screenshots light/dark before/after.

## Decisions

None new; follows "Lists: one set of rows and headers" (docs/DECISIONS.md).

## Risks

- The Files page's search field moves into a shared component: same markup, its e2e (content search) must stay green.
- Phone: rows must stay 44 px or more to tap (ListRow's phone tokens give 48 px).

## Tests

`bun run typecheck`, `bun run check:prepush`, `cd web && bun run test`, web e2e work-card.spec.ts and the Files
search specs.

## Result

Built as planned in https://github.com/trina-app/trina-ax/pull/1425. One change during the work: the owner asked
(12-12) for "폴더에서 보기" in the header rather than the footer, so the shared Modal gained an optional `headerEnd`
slot. The search placeholder and the no-match line reuse existing strings (files.search.placeholder, picker.noResults),
so no new i18n keys.
