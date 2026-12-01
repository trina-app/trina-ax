# Room message attachments in a tidy, Slack-like layout

- Date (UTC): 2026-12-01 04:49
- Branch: `feat/room-attachments-layout`
- Status: done
- Where: `web/src/components/rooms/RoomMessages.tsx` (+ a small server change in `server/src/rooms/`). Why: room
  messages with several files look ragged and out of order (see docs/REPOSITORY-RULES.md: rooms are component B).
- Version impact: patch — a layout fix and a sort-order fix, one additive column; no API shape change, no new feature.

## Goal

A room message with several attachments (say 3 PDFs and 1 picture, under a shared-message card) shows them messily:
chips of uneven width (each as wide as its name), names cut at different widths, a picture floating between chips, the
order mixed up (1, 3, 2), and every chip carrying a "leads › Chat attachments" folder link and a download icon. People
should see their attachments the way Slack shows them: in the order they attached them, pictures as one tidy group,
files as even cards stacked one under another, all on the message text's left edge.

## What we found

1. **The order really is wrong after a reload, not only on screen.** `room_files` rows are written when an upload
   *finishes* (`rooms/files.ts` sets `created_at` then), and a message's files are read `ORDER BY created_at, id`
   (`rooms/store.ts`, `link-previews.ts`, `post-to-room.ts`). Uploads run in parallel, so a big file attached second
   lands last. The sender's own copy shows the right order until the server's copy replaces it. The client already
   sends `fileIds` in attach order (`store/rooms.ts`), but the server ignores that order.
2. **The layout is one `flex-wrap` row** (`Files` in `RoomMessages.tsx`): file chips size to their names
   (`max-w-[220px]` on the name), a single picture is a 320x240 item in the same row, so the row wraps around it and
   reads as 1, 3, 2. Two or more pictures already get the even gallery (`PictureGallery`, lib/imageGallery.ts).
3. **The ✦ side chat does not use this component.** It draws messages with the AI chat's `AttachmentView`
   (`components/chat/Messages.tsx`), which already uses fixed-size tiles in attach order. It is out of scope; no change.
   The thread panel, DMs and group chats all use `RoomMessages` `Files`, so they all get the fix.

## Slack reference

The Slack test workspace (read only, nothing posted) has no message with two or more attachments, so this follows
Slack's well-known behaviour, not a live look: files keep the order they were uploaded in; pictures show as thumbnails
(one picture as one bounded preview, several as a grid); other files are cards of one width stacked one under another,
each with a type icon, the name and a muted type line; the card's actions (download, share, more) appear on hover at
its right end. Not confirmed live: whether Slack puts a picture group before or after the files in a mixed message.
We put pictures first (one block), then the files, each group in attach order, so a picture never sits between cards.

## Scope

In:
- **Order:** keep attach order on the server. New additive migration `474_b_room_file_position.sql`: `room_files.position
  INTEGER` (NULL for old rows). `RoomService.send` sets it from the index in `fileIds`. Every read of a message's files
  orders by `position` first, then `created_at, id` (old messages keep today's order).
- **Layout** (`Files`): one column, left-aligned, even gaps (`gap-1.5`):
  1. pictures first as one group: 1 picture = one bounded preview (as today, max 320x240, on its own line); 2 or more =
     the existing gallery. Videos with a frame join the picture group, in order.
  2. then the other files, in attach order, each a **file card of one fixed width** (`w-[300px] max-w-full`): file-type
     icon in a small tinted square, name on line 1 (one line, cut with … at the same width on every card, full name in
     the tooltip), and a muted second line "PDF · 1.2 MB" (type from the extension, then size; "Only in this
     conversation" joins that line when it applies). Deleted/unavailable files take the same card size with a dashed
     border.
- **Actions on a card (lean):** the card itself opens the file (viewer or panel, as today). Download and "Save to team
  folder" / "Open in team folder" move into a small hover/focus action group at the card's right end (computer); on a
  touch screen they are in the long-press menu, which already has Download, Save to team folder and Open in team folder.
- **Removed from the card:** the always-visible folder link ("leads › Chat attachments") and the always-visible download
  icon. The folder place stays in the card's tooltip and accessible name and in the "Open in team folder" action/menu
  item; nothing is lost, it just stops repeating on every card.

Out:
- The ✦ side chat's / AI chat's attachment tiles (different component, already even).
- The mobile app's own list (it gets the server order fix for free; its layout is a separate change).
- The shared-message preview card above the files (unchanged; files simply start under it, left-aligned).

## Steps

1. migration 474 (check `server/migrations/` on fresh `dev` again before the PR) and `position` set in
   `RoomService.send` (each id's index in `fileIds`, the first index when an id repeats); reads in `rooms/store.ts`,
   `rooms/link-previews.ts`, `chat/post-to-room.ts`, `rooms/inbox.ts`, `notifications/push-service.ts` (was rowid) and
   `system/team-export-zip.ts` order by `position`. Not `rooms/search.ts` (it orders search hits, not one message's
   files). `position` stays out of the API (`fileOut` maps fields one by one). Unit test: send 3 files whose uploads
   finish in reverse order, read the message and the phone notice's files, get attach order.
2. `Files`: pictures group, then a stacked column of `FileCard`s; `FileChip` becomes `FileCard` (fixed width, two lines,
   hover actions). `RoomVideo`'s "cannot decode" fallback becomes the card.
3. `InTeamLink`: from a labelled link on the card to an icon button in the hover group (place in tooltip/aria-label).
   The group hides with `opacity-0` + `group-hover:` / `group-focus-within:` (as the old save button did), never
   `display: none`: in the Tab order, read by screen readers, the card's width fixed. On touch screens it is
   screen-reader only (`pointer-coarse:sr-only`): the lean card, the long-press menu has every action (a deliberate
   trade, written in the decision file, as is "pictures first" being our choice).
4. Update the tests that read `room-file-in-team` / `room-file-download` as always visible (they hover first).
5. New e2e `web/test/e2e/room-attachments-layout.spec.ts` at 1440 and 390, light and dark: 1 picture, several pictures,
   files only, mixed (3 PDFs + 1 picture: pictures first, files in order, every card the same width and the same left
   edge as the text), long names (same width, cut, full name in tooltip). Screenshots looked at, not only asserted.
6. ui-polish and impeccable visual pass on the screenshots.
7. `changes/room-attachments-layout.md`; decision `docs/decisions/20261201-room-attachments-layout.md` (it changes part
   of `20261117-room-file-save-btn.md`: the saved file's folder link moves off the card into the hover group and menu).

## Decisions

- New: `docs/decisions/20261201-room-attachments-layout.md` (attach order kept by the server; pictures grouped first,
  files as fixed-width cards; folder link and download on hover/menu only).
- Changes: `docs/decisions/20261117-room-file-save-btn.md` "Already saved" (the quiet folder link on the chip).

## Risks

- Migration number: component B owns 200–299 and 400–499 (check:migrations), so 474 (473 is the highest B on dev), not 704; re-checked against dev and open PRs before the PR.
- Phones: a 300px card fits a 390 screen; `max-w-full` keeps it inside narrower columns (thread panel).
- Five app languages: the type label is the file extension (no new words); no new i18n keys expected, at most an
  aria label reuse.
- Existing e2e that click the visible download or folder link need a hover first.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, the rooms unit tests (`web/test/unit/room-*`,
`structure-polish`), the server rooms tests, and the room e2e specs that touch files (`room-files-open`,
`room-save-to-team`, `room-group-folder`, `room-file-viewer`, `project-room`, `make-project`) plus the new layout spec.

## Result

Built as planned, with the review's fixes folded in above. Differences: the Tooltip now shows its label for words cut
with "…" (`saysIt` treats a truncated span as not saying it), so a long file name's tooltip appears; the old "Here
only" short words on phones are gone (the full words fit the card's second line and truncate there). The Inbox line
(`rooms/inbox.ts`, rowid) orders by `position` too. PR: https://github.com/trina-app/trina-ax/pull/885.
