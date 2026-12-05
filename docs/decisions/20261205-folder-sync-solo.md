# A chat with no project syncs a folder of its own; shared by name, it moves to shared/ and the chat manages who can open it

- Date: 2026-12-05
- Status: accepted
- Supersedes: none (adds to [the folder sync](20261202-folder-sync.md), whose "Later" listed solo chats and chats
  shared by name)
- Branch: feat/folder-sync-solo (PR 5 of the folder sync; plan `docs/AGENTS/plan/20261205-1012-folder-sync-solo.md`;
  owner decision 11 of the plan `docs/AGENTS/plan/20261202-0756-terminal-project-git.md` on `plan/terminal-project-git`)

- **Ask:** a chat with no project (a person's own chat, or one they share with chosen people) should keep a folder in
  step with their computer too, like a project chat. When such a chat is shared by name, everyone in it should work on
  the same folder, and only they.
- **Rule:**
  - **Where the folder is.** A chat that is its creator's alone: `users/<creator>/Synced/<chat title>/` (only they can
    open it). A chat shared by name: `shared/<chat title>/`, a limited folder. The title becomes one checked folder name
    (`server/src/sync/chat-folder.ts titleSegment`: separators, characters Windows cannot store, control and invisible
    characters become spaces; no dot or space at either end; at most 80 characters; a name the team folder refuses
    becomes "Chat <id end>"; a name taken gets " (2)"). The folder is made at the first link. A room's side chat and
    the server's own chats are not synced; a subfolder is not offered (the chat's folder is linked whole).
  - **Its own tables.** `sync_roots` (704) keeps `project_id NOT NULL` and a fixed kind list, and tables are never
    rebuilt, so migration 705 adds `sync_chat_roots` (chat id, folders row id) with its own `sync_chat_journal`,
    `sync_chat_pending` and `sync_chat_idmap` (the same columns), and `chat_folder_events`. `server/src/sync/tables.ts`
    picks the tables by the root; every sync statement takes its names from there. Root ids are uuidv7 in both.
  - **Kept by id.** The root points at a folders row, so a move or a trash restore needs no follow-up. Its chat id has
    no foreign key: when the chat is gone the folder and its history stay.
  - **Access managed by the chat.** The folder's rules are the chat's own people: its creator and every person and group
    it is shared with, each with edit (`chatFolderRules`). Guests never get a rule (they read nothing outside their one
    project). They are written in the same transaction as the chat's people (`chat/people-share.ts`: the save and
    "Leave this chat"), so someone removed loses the folder before the save answers. Admin › Folder permissions and the
    AI's change_folder_access (`admin/folder-save.ts`) and removing the folder's settings (`DELETE
    /api/admin/folders/:id`) answer 409 `managed_by_chat` with the chat's title. `Folder.managedByChat` and
    `SyncFolder.chat` say which chat; Files shows "Who can open this folder follows the chat “…”. To change it, change
    the people in the chat." with a link to the chat, and Admin › Folder permissions shows only that line for it. The
    rules carry no `origin`, so invariant 7 (`policy/invariants.ts`) holds; "managed" is not stored in the rules at all,
    it is read from `sync_chat_roots`: a root on the folders row, outside `users/`, whose chat is there and not in the
    trash.
  - **The move.** When the chat is shared by name (and later whenever its people change while its folder is still in
    its creator's files), the folder moves onto a new `shared/<title>/` made with the chat's rules first
    (`TeamFiles.moveFolderOnto` with `into: 'shared'`, as a personal project moves onto `projects/<name>`): versions,
    attachments and the folder's file history follow, nothing is copied. It runs under the folder's own chain, the same
    one every sync call takes (`SyncService.locked`: a chain per chat root, because the path changes; inside it the
    folder's queue, which in `users/<id>/` is the person's own-folder queue too), so a send never runs during the move.
    The repo is keyed by the root's id: its history and every computer's link stay; the next call answers with the new
    path. A move that fails leaves the folder where it was (its creator's alone) and the share stands; the creator's next
    link tries again. Until it is moved, someone else in the chat who links is told they cannot open the folder.
  - **One line in the chat.** Everyone in it sees "Dion's synced folder moved to Company-wide › Promo. Only the people
    in this chat can open it." (`ChatAudience.events` kind `folder`, from `chat_folder_events`; the path as it is now,
    shown only to someone who can open it).
  - **Afterwards.** The chat made private again (nobody listed): its rules become its creator's alone; the folder stays
    in `shared/`. The chat in the trash or gone (its creator's account deleted, then the chat purged): no chat manages
    the folder; it stays with the team with its history (Files › Version history), and its rules can be changed like any
    folder's. A folder still in `users/` follows the personal folder as before (archive or delete); a root whose folders
    row is purged is dropped with its repo (`sync/cleanup.ts deadChatRoots`).
  - **Desktop.** A chat with no project offers the terminal pane's folder button ("Link a folder to this chat"); the
    link key is `chat-<chat id>`. The pane names the team folder in the Files screen's words ("My files › Synced ›
    Promo"). The link sheet is unchanged.
- **Why:** the owner's decision 11. Keeping the history across the move was asked for in this PR's brief; the plan's
  "Later" note had suggested starting a new history so a private chat's old points do not reach new people. Sharing a
  chat by name already shows them its whole conversation, and the share check names the files it made; the same people
  get the folder's points. Writing the rules in the save's own transaction leaves no window for someone removed.
  Separate tables because the migration rules forbid rebuilding `sync_roots`.
- **Left out:** "Undo this run"; room side chats; renaming the folder when the chat is renamed; moving the folder back
  into `users/` when the chat is made private again. The owner and admins can open the folder as they can any limited
  folder outside `projects/` (the existing model).
- **Tests:** `tests/unit/b-sync-chat.test.ts` (the folder name; a solo chat's link, send and receive; the move on
  sharing keeps the sync id, the history and the computer's link; access only for the chat's people; not editable from
  Admin › Folder permissions, by path, or by the AI's save; added and removed people in the same save; leave; the chat
  gone; a chat shared before its first link; guests; a send running when the chat is shared: the move waits, the file
  arrives at the new place), `tests/unit/b-sync-routes.test.ts` (a chat with no project links whole).
- **Version impact:** minor: a new kind of synced folder and a new visible behaviour when a chat is shared.
