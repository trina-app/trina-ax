# Folder sync PR 5: solo chats and chats shared by name

- Date (UTC): 2026-12-05 10:12
- Branch: `feat/folder-sync-solo` (stacked on `feat/folder-sync-desktop`, PR #1028)
- Status: done
- Where: server (sync, chat sharing, folder access), web (Files, Admin › Folder permissions, chat lines), desktop
  (terminal pane). Why: the owner's decision 11 of the folder sync plan
  (`docs/AGENTS/plan/20261202-0756-terminal-project-git.md` on `plan/terminal-project-git`, "Later": "Solo chats and
  chats shared by name"), now asked for (see docs/REPOSITORY-RULES.md).
- Version impact: minor: a new kind of synced folder and a new visible behaviour when a chat is shared.

## Goal

Today only a project chat's folder can be kept in step with a computer (#1028). A chat with no project gets nothing:
the pane says "This chat has no project". After this PR:

- A solo chat (no project) can link a folder too. Its team side is a folder in the person's own files:
  `users/<me>/Synced/<chat title>/`, only they can open it.
- When that chat is shared by name, its folder **moves** to `shared/<chat title>/`, limited to the chat's people. Its
  access is **managed by the chat**: it changes only when the chat's people change, Files and Admin › Folder
  permissions say so and do not let anyone edit it. People added to or removed from the chat gain or lose the folder
  in the same save.
- The move keeps the hidden history (the repo is keyed by its sync id; the path is read at each call) and every
  computer's link keeps working.
- Everyone in the chat sees one line where it happened: "Dion's synced folder moved to Shared › Promo. Only the people
  in this chat can open it."

## Scope

In:
- Migration `705_g_folder_sync_chats.sql` (additive: the migration rules forbid rebuilding `sync_roots`, whose
  `project_id` is NOT NULL): `sync_chat_roots` (chat id, folders row id) and its own `sync_chat_journal`,
  `sync_chat_pending`, `sync_chat_idmap` (the same columns, keyed to `sync_chat_roots`), and
  `chat_folder_events` (the chat's "folder moved" line; `chat_audience_events.kind` has a fixed CHECK list).
- `server/src/sync/tables.ts`: which tables a root uses. Every sync statement goes through it.
- Link of a chat with no project: refused for a room's side chat, a room's chat and a scheduled run's chat; a guest
  is refused as today. A private chat: `users/<me>/Synced/<title>/`. A chat shared by name: `shared/<title>/` with the
  chat's rules at once. The title becomes one checked path segment (control, format, separator and refused names
  removed, at most 80 characters, " (2)" when taken).
- One lock per chat root (its own chain, plus the person's own-folder queue while it is in `users/`), shared by the
  move: a sync and a move never interleave.
- On share (`putChatAudience`) and leave (`leaveChat`): the rules of a chat folder already in `shared/` are written in
  the same transaction as the people (no window for someone removed). The first share moves a folder still in
  `users/` onto a new `shared/<title>/` made with the rules first (as `moveFolderOnto` does for a project), under the
  root's lock; the event line is added.
- "Managed by the chat": a column-free rule kept in `sync_chat_roots`: a folder that a live chat shared by name
  manages refuses `saveFolderAccess` (Admin › Folder permissions and the AI's change_folder_access) and
  `deleteFolder` with 409 `managed_by_chat`; `Folder` and `SyncFolder` say which chat. Invariant 7 is untouched:
  rules carry no `origin`.
- Chat owner leaves the team: a folder in `shared/` stays with the team (its root lives on without the chat; Files ›
  Version history still works; its rules become editable once no chat manages it). A folder still in `users/` follows
  the personal folder as today.
- Desktop: a chat with no project offers the folder button ("Link a folder to this chat"); the pane names the team
  folder in Files words (My files › Synced › Promo). The link sheet itself is unchanged.
- Words in en.ts (web and desktop) and every locale.

Out:
- "Undo this run" (later), room side chats (later), renaming the folder when the chat is renamed, moving the folder
  back into `users/` when the chat is made private again (it stays in `shared/`, its access is then the creator's).
- A new history (re-root) on the move: the brief keeps the history. The plan's "Later" note asked for a re-root so a
  private chat's old history is not shown to new people; sharing a chat by name already shows them the whole chat, and
  the share check lists the files it made. Noted as an open point in the PR.

## Steps

1. Migration 705 and `server/src/sync/tables.ts`; switch every sync statement to it.
2. `SyncService`: chat roots in `where`, `rootFor`, `link`, `locked`; `server/src/sync/chat-folder.ts` (title, make,
   rules, move, managed check).
3. Hooks in `chat/people-share.ts` (save, leave) and `chat/folder-sync-turn.ts`; guard in `admin/folder-save.ts` and
   the folder delete route; `Folder.managedByChat`, `SyncFolder.chat`, `ChatAudience.events` kind `folder`.
4. Web: the managed line in Admin › Folder permissions (read only) and on the Files screen inside the folder; the chat
   line.
5. Desktop: `chatProject` for a chat with no project; pane words.
6. Tests: `tests/unit/b-sync-chat.test.ts` (link, move keeps history and syncId, move racing a send, access after
   removal, guest, rules not editable from Files or the AI, leave, owner deleted, title segment), desktop unit.
7. Screenshots 1440/390, light/dark, ko/en.

## Decisions

New: `docs/decisions/20261205-folder-sync-solo.md`. Changes the "Later" list of
`docs/decisions/20261202-folder-sync.md`.

## Risks

- Migration number: the highest on `dev` and on #1028 is 704; this takes 705. The GitHub-mode PR built on the same base
  may take 705 too: whichever lands second renumbers to the next free number.
- Permissions: the owner and admins read every folder outside `projects/` (the existing model), so they can open a
  chat folder in `shared/` as they can any limited team folder. Guests never get a rule (they read nothing outside
  their project).
- Concurrency: move against a send (one lock), rules against a removal (one transaction).
- Six languages, phone width, dark mode.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, the sync unit tests
(`tests/unit/b-sync-*.test.ts`, `e-folder-sync.test.ts`), the new `b-sync-chat.test.ts`, the sharing tests.

## Result

Built as planned (decision `docs/decisions/20261205-folder-sync-solo.md`). Differences: the desktop has no link sheet
(#1028 links with the pane's folder button and the system picker), so only the button's words change; the decision file
is named after the branch. Tests: `tests/unit/b-sync-chat.test.ts` (11), the sync and sharing suites. Screenshots of the
chat line and the Files line at 1440/390, light/dark, en/ko were checked on a demo server.
