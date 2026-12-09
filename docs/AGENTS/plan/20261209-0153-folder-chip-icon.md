# Folder chip: icon only until a folder is linked; the folder panel says what linking does

- Date (UTC): 2026-12-09 01:53
- Branch: `fix/folder-chip-icon`
- Status: done
- Where: web (chat header chip), desktop (folder panel, its strings). Why: the owner, from a shared project chat: "폴더
  고르기 글은 없애고 내 로컬 폴더를 연결한다는 느낌의 아이콘만 두는게 어때", and "실행중인 프로그램이 없어요는 무슨 말이지"
  on the panel (see docs/REPOSITORY-RULES.md)
- Version impact: patch, wording and a smaller chip in an existing header and panel; no protocol or data change

## Goal

A person in a shared project chat sees a "폴더 고르기" text button in the header and does not know what it does. Make
the unlinked chip a single icon that reads as "link a folder on my computer", with a plain tooltip, and make the folder
panel say in one line what linking does (the AI works in that folder; its files sync with the team folder that the
project's members can see). Drop the empty "Running" section that confused the owner.

## Scope

In:
- `FolderChip.tsx`: no folder linked: icon only (lucide `FolderSymlink`), tooltip and aria-label "Link a folder on this
  computer" (6 languages, `chat.folder.link`). Linked: the same icon and the folder name. Running count and dot stay.
- Folder panel (`desktop/src/ui/terminal.ts`): no folder yet: one plain line under the title on what linking does
  (project chat: synced with the project's team folder, its members see the files; a chat of its own: the chat's
  folder, people in the chat see them); the button reads "Link a folder on this computer" like the chip.
- The "Running" section shows only when the AI left programs running, headed "Programs the AI left running"; the
  app-menu view (every chat) keeps its empty line.
- The first-link question (`sync.firstAsk`, `sync.bothAsk`) gets one plain clause: everyone who can open that team
  folder sees the files. No new card.

Out: who may link, how the sync works, the web app (the chip is desktop-only).

## Steps

1. Plan (this commit).
2. Chip and its strings; panel strings and rendering; first-link clause.
3. Tests: `web/test/unit/folder-chip-open.test.tsx`, desktop e2e for the panel; typecheck, check:prepush.
4. Real desktop walk on a QA copy, shots KO/EN, light/dark, narrow.
5. Decision file, changes note, PR, review, queue.

## Decisions

`docs/decisions/20261209-folder-chip-icon.md` (narrows the chip of 20261206-chat-folder-first and the panel sections
of 20261208-folder-side-panel).

## Risks

Six languages for every string. Narrow header: the chip is `shrink-0`; icon only takes less room than before.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test web/test/unit/folder-chip-open.test.tsx`, desktop e2e
`folder-side-panel.spec.ts`.

## Result

Built as planned. The chip uses lucide `FolderSymlink` (16 px alone, 14 px with the name); `chat.folder.choose` and
`chat.folder.running` are gone, `chat.folder.link` is new. The panel's no-folder line has two versions (project chat,
chat of its own). The first-link question has one line under it (`sync.whoSees`). Walked in the desktop dev build
against a copy of QA-Acme (KO/EN, light/dark, 1440 and 900 px wide).
