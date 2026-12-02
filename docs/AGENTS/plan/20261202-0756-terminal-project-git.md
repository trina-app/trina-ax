# Desktop terminal: a chat's folder kept in step with the team server, history in a hidden git there

- Date (UTC): 2026-12-02 07:56
- Branch: `plan/terminal-project-git` (this plan). Code: `feat/folder-sync-server` (PR 1), `feat/folder-sync-desktop`
  (PR 2), `feat/folder-sync-solo` (PR 3). All three start after #918 and #919 are on `dev` (same files:
  `desktop/src/main/terminal.ts`, `server/src/chat/terminal-tools.ts`, `server/src/chat/terminal-files.ts`).
- Status: draft
- Where: server (files, chat) and desktop (E). Why: the owner's decisions of 2026-12-02 on several people working on
  one code-made video project (HyperFrames) from their own computers through shared chats (see docs/REPOSITORY-RULES.md).
  Code owner: pras. Product owner: Dion.
- Version impact: minor for each PR. New behaviour and new API routes; older desktop apps and servers keep working
  (an old app never calls the new routes; a new app sees 404 on an old server and keeps today's plain folder).

## Goal

Marketing videos are now code: HTML/JS projects plus media. Several people work on one project from their own
computers in a shared chat. Today the only bridge is `terminal_files` (#919, `server/src/chat/terminal-files.ts`): it
copies single files and never overwrites (it writes "name (2)"), so versions tangle. Plan (i) "Heavy jobs" of
[20261201-1543-terminal-always-shared](20261201-1543-terminal-always-shared.md) checked that there is no folder sync
at all.

After this work, the folder a project is linked to on a person's computer is kept in step with the project's team
folder: before each AI terminal run the app brings the folder up to date; after it, the app sends the changes back.
When two people changed the same file, the AI combines the changes. People never see or type git. History is the
Files screen's existing "restore earlier version".

## Owner decisions (fixed)

1. Non-developers never see or type git.
2. The repo lives on the team's own server, next to the team files. No GitHub or other outside service. Same folder
   permissions as team files (can read = can receive, can edit = can send). The same on self-hosted servers. In the
   team server's backup.
3. Commands run only on the sender's own computer. Shared chats never run on the chat owner's computer.
4. Before an AI terminal job the app updates the folder; after it, it saves and sends automatically. The AI merges
   conflicts; only cases it cannot resolve ask people.
5. Large media stay out of git, as plain team files.
6. History is shown as the team folder's "restore earlier version", never as git.
7. Shared chats first; solo chats use the same mechanism quietly.
8. No new server port: the existing https connection and sign-in of the desktop app.
9. Lands after #918 and #919.
10. (added 2026-12-02) The repo belongs to a folder everyone in the chat can open: the project folder, or a folder in
    `shared/` or a group folder the chat is tied to. Never the chat owner's personal folder for a shared chat. Solo
    chats use the person's personal folder.

## What is there today (origin/dev `e7f0d53ede`)

- **Projects and folders.** `projects.folder_path` (`server/migrations/001_init.sql:49`). Who sees a project's chats
  = who can read its folder (`canSeeProject`, `server/src/chat/projects.ts:53`; `server/src/chat/shared.ts` header).
  A personal project (`users/<id>/…`) never shares its chats (`isPersonalFolder`, `projects.ts:25`). Team project
  chats are shared by default (`shared.ts`, `chats.shared_at`).
- **Chats shared by name** have no project and no folder: `chats.people_shared_at` + `chat_audience`
  (`server/src/chat/store.ts:30`, `server/src/chat/people-share.ts`).
- **Personal folders cannot carry rules:** `users/` is only its owner's (`server/src/admin/access-rows.ts:47`). When
  someone's account is deleted, the personal folder goes to the owner's archive or is deleted (docs/DECISIONS.md
  "deleting is as heavy as before", line ~12624); their shared chats go after the chat trash days
  (`server/src/chat/chat-lost.ts`).
- **Permissions:** every path through `authorize()` (`server/src/policy/authorize.ts`) with `RuleSet`
  (`server/src/policy/access.ts`): additive rules, plus "Limit access" folders (`limitedAt`) that cut what comes from
  above. Guests read one project only (`guestProjects`, `access.ts`), with smaller write caps
  (`guestMaxWriteBytesPerTurn` 50 MB, 200 files: `server/src/config.ts`).
- **Versions:** each overwrite keeps the old file in `.system/history` and a `file_versions` row
  (`server/src/files/store.ts` `saveVersion`; `server/src/team-files/service.ts`). The Files screen's version history
  and restore read them; the AI reads them with `read versions` ([20261117-ai-file-versions](../../decisions/20261117-ai-file-versions.md)).
  `.system` is hidden from lists (`server/src/policy/names.ts` `hiddenEntry`).
- **Backup:** the team archive includes `.system` (history, trash) but not `.system/backups`; it is incremental by
  size and mtime and leaves out `node_modules` and the other `REGENERABLE_NAMES` (`server/src/system/backup.ts`
  header, `server/src/system/regenerable.ts`). The team export zip leaves `.system` out
  (`server/src/system/team-export-zip.ts:5`).
- **Desktop to server:** the app calls the team server with the team page's own session
  (`app.webContents.session.fetch(origin + path)`, `desktop/src/main/app-window.ts` `chatProject`); POSTs need the
  CSRF header and origin (`server/src/http/middleware.ts:285`). Request bodies stop at about 51 MB
  (`SMALL_UPLOAD_MAX` 50 MB, `shared/src/api/common.ts:33`, `server/src/main.ts:220`); larger files go through
  resumable 8 MB chunked uploads (`server/src/uploads/sessions.ts`).
- **Free-team sleep:** a signed-in API request counts as use; an open idle connection does not; the control plane
  wakes a sleeping server on the next request (`server/src/system/activity.ts` header).
- **Migrations:** highest on dev is `703_g_problem_reports.sql`. Open PRs with migration files: #935 and #681 (they
  touch 136, 476, 367). This work takes **704**; re-check before PR 1 is pushed.

## The design in one paragraph

The **team folder stays the truth people see**. The server keeps one hidden bare git repo per synced folder in
`.system/git/`. The repo is only the engine: it remembers which state each computer last had, so the server can do
three-way merges and the computer can ask "what changed since X". The **computer runs no git at all**: the app keeps
a small list of what it last synced (path, size, sha256) and sends or receives plain files. Every change the server
accepts is written into the team folder through the normal Files code as the person who sent it, so each file gets
its usual version entry, and history, restore, search and the AI's file tools work as they do today.

## Where the repo sits (decision 10)

**The sync folder of a chat:**

| Chat | Sync folder | Who can open it |
|---|---|---|
| Team project chat, shared (default) or "Only me" | the project folder (`projects.folder_path`) | the project's people (`canSeeProject`): the same people who see the chat, by construction |
| Chat in a personal project | that personal project's folder | only its owner (its chats are never shared) |
| Solo chat, no project (PR 3) | `users/<me>/Synced/<chat title>/` | only the person |
| Chat shared by name, no project (PR 3) | `shared/<chat title>/`, a "Limit access" folder whose rules are the chat's people and groups (edit) | exactly the chat's audience |
| A room's side chat | not synced (later; rooms have their own files folder, [20261121-department-room-files](../../decisions/20261121-department-room-files.md)) | |

- In the folder picker the person may choose a subfolder of the project folder instead of its top (for a project
  folder that also holds documents). One picker, the one the pane has now.
- **A solo chat shared later (PR 3): the folder moves.** When a no-project chat with a sync folder in `users/<me>/` is
  shared by name, the share step moves the folder to `shared/<chat title>/` (a free name if taken) and makes it
  "Limit access" with the chat's people and groups as editors. The share dialog says it in one line: "Its project
  folder moves to Shared ▸ Promo so everyone in this chat can open it." / "모두가 열 수 있도록 프로젝트 폴더를 공유 ▸
  Promo로 옮겨요." When the chat's people change, the folder's rules change in the same save (`people-share.ts`).
  Why move and not grant: a personal folder cannot carry rules (`access-rows.ts:47`), and it leaves the team with its
  owner (archive or delete). A team folder stays when the creator leaves and shows on the Files screen to exactly the
  chat's people. The move uses the Files move code, which keeps versions (`file_versions.path` follows the file,
  migration 301) and the repo (keyed by sync id, not path).
- **Someone who cannot open the folder cannot sync.** A member or guest without read access gets no link; the pane
  says: "You can't open this chat's folder (Projects ▸ Promo), so your computer can't get its files. Ask Dion for
  access." / "이 채팅의 폴더(프로젝트 ▸ Promo)를 열 수 없어서 컴퓨터로 파일을 받을 수 없어요. Dion님께 권한을
  요청하세요." Read-only people receive but never send: "You can view this folder but not change it, so changes here
  stay on your computer." / "이 폴더는 볼 수만 있어서 여기서 바꾼 내용은 내 컴퓨터에만 남아요." The terminal itself
  works as today in both cases.
- **The chat owner leaves the team.** Project folders and `shared/` folders are the team's: nothing changes, the repo
  stays, others keep syncing. The chat may go after the chat trash days (`chat-lost.ts`); its folder and repo stay, and
  a new chat linked to that folder picks the repo up. A sync folder inside the person's own `users/<id>/` follows the
  personal folder: to the owner's archive (the repo record moves with it, read-only) or deleted with it.

## Server: repos, API, permissions

### Storage

- `.system/git/<syncId>.git`, a bare repo, one branch `main`. Created on the first link. Never inside the visible
  folder, so the AI's file tools and the Files screen never see it.
- **Migration `704_c_folder_sync.sql`:**
  - `sync_roots(id, kind 'project'|'folder', project_id NULL, folder_path NULL, head TEXT, created_by, created_at,
    trashed_with NULL)`. For `project` the folder is read from `projects`, so project moves need nothing; for `folder`
    the path is kept up to date by the same move and trash hooks as folder shares (`sharesMoved`, `sharesTrashed`).
  - `sync_pending(id, root_id, user_id, chat_id, turn_id, base, incoming, conflicts_json, created_at, done_at)`: a
    computer's change set waiting for the AI to finish a merge.
- Repo code is pure JavaScript in the server bundle: **isomorphic-git** (MIT) for objects, trees, commits and refs,
  and **node-diff3** (MIT) for line merges. Both pinned, in NOTICE. No system git and no spawned process on the server.
  Why: the Docker image installs only the `minimal` and `docker` groups (`docker/Dockerfile`), so it has no git; the
  office Mac has only Apple's `/usr/bin/git` stub; and pure JS runs no hooks, filters or repo config.

### Two snapshots per sync

- **The team folder side.** Under the root's lock, the server reads the folder (with the same exclusions as the
  computer, below) and, if it differs from `main`, commits it on top of `main` as "team folder". Edits made on the
  Files screen, by the server AI or by an upload arrive this way. No watcher: this runs only when a computer syncs.
- **The computer side.** The computer sends its changes since its last synced commit (`base`). The server builds a
  commit with parent `base` from them.

### API (existing session, CSRF header, no new port)

- `POST /api/sync/link {chatId, subfolder?}` → `{ syncId, folder, head, canSend }` or a plain refusal.
- `GET /api/sync/:id/changes?since=<commit>` → the changed and deleted paths since that commit and the files' bytes
  as one zip stream (`server/src/files/zip-stream.ts`); media files only as `{path, size, sha256, version}`, fetched
  with the existing download route.
- `POST /api/sync/:id/send` (zip body, at most 45 MB; more is sent as several requests in order) `{ base, deletes,
  media: [{path, uploadId}] }` → `{ head, received, sent, conflicts }`. Media come through the existing chunked
  uploads first and are named by upload id.
- Every call re-checks access at that moment; nothing is cached.

### Permission checks

- **Receive:** `read` on the sync folder for that person now (`canRead`, `projects.ts:18`), project visible
  (`canSeeProject`), guests only in their one project.
- **Send:** `write` on the sync folder, and each written or deleted path through `authorize(…, 'write')` again when it
  is applied (the Files code does this). Skills folders, `.system`, links and hidden names refused as today
  (`SKILL_FILES_REFUSAL`, `hiddenEntry`). Guests: the guest caps per send. Storage: `assertStorageRoom`.
- **A "Limit access" folder inside the sync folder:** sync of that folder is off, because some people of the chat
  would get files they may not open. The pane says: "Sync is off: a folder inside Promo has its own access. Ask an
  admin to remove the limit or link a folder without one." Additive rules inside (giving someone more) are fine.
- **Audit:** `sync.send` and `sync.receive` (counts, sizes, sync id, chat, turn; no names of files, no content).

### Applying a send

1. Lock the root. Take the team folder snapshot.
2. `base` == `main`: apply the computer's changes to the team folder through `TeamFiles` as the sender, actor
   `{ userId, turnId, via: 'sync' }`: each overwrite keeps the old version, deletes go to the trash (restorable). Then
   commit and move `main`.
3. `base` != `main`: three-way merge per file (node-diff3), base = `base`'s tree.
   - Clean: apply the merged result as in 2. The merge commit has both parents.
   - Text conflicts: apply every clean file now. For the conflicting files, keep the team version in place and store
     the computer's version with conflict markers in a hidden per-chat area that the AI reads as
     `sync:conflicts/<path>` (a virtual place like `chat:files/`, `server/src/files/virtual.ts`). Write a
     `sync_pending` row. `main` does not move for those files.
   - Binary or media both changed, or changed on one side and deleted on the other: keep both, as the Files screen
     does (`conflictCopyName`, `server/src/files/store.ts`): "logo (Raka's computer).png". No question.
4. The computer then receives `main` (and keeps its unsent commit as `base` until the pending merge is finished).

## How the AI resolves conflicts

- The sync runs inside a `terminal_run` call (below), so its result goes back to the AI in the same turn. A conflict
  adds to the tool result: "Both the team folder and Dion's computer changed index.html and scene2.js. The computer's
  versions with conflict markers are at sync:conflicts/…; write the combined file to the team folder, then the next
  sync finishes." The AI uses its normal `read` and edit tools on the team folder. No git, no shell editing on the
  computer (the #918 guard refuses multi-line commands anyway).
- **Finishing:** at the next sync (or the end of the turn), for a pending row whose conflicting paths were all written
  after it and hold no markers, the server makes the merge commit (parents: team snapshot, the computer's commit).
  The computer's commit is then inside `main` and the computer simply moves forward.
- **What asks people:** only when the AI cannot tell which change is wanted (two different intents on the same
  lines). It asks in its answer, in plain words, as any question. No new card.
- A pending row nobody finishes in 24 hours is dropped: the team version stays, and the computer's version stays in
  the file's version history as an earlier version (it was saved as one when it was dropped), so nothing is lost.

## Desktop: when and how it syncs

- **When:** inside `terminal_run`, for a chat whose project or chat has a sync folder linked on this computer:
  1. before the line is typed (after the person's click or a matching Always rule): send local changes, then receive;
  2. when the run's result goes back to the server (the command ended or the call's wait ran out): send, then receive.
  Nothing else: no timer, no polling, no file watcher. So it never keeps a sleeping free team awake on its own.
- **Also included:** changes the person made by hand (in their own tab or editor) are sent at the next AI run.
- **What the app keeps:** `<user data>/sync/<team>/<userId>/<syncId>.json`: the folder, last synced commit, and per
  path `{size, mtimeMs, sha256}`. Nothing is written into the folder: no `.git`, no marker file. The person's own
  `.git` in the folder, if any, is left alone and never sent.
- **Writing received files:** temp file plus rename, only when the file on disk still has the size and hash the app
  last recorded (a file changed meanwhile is sent at the next sync instead). Folders on the way are checked with
  realpath; a symlink on the way is refused, as in `terminal_files`.
- **One sync at a time per folder** (a mutex in the main process); two tabs in one folder wait for each other.
- **Not sent, at any depth:** `.git`, the `REGENERABLE_NAMES` (`node_modules`, `.next`, …), `.env` and `.env.*`,
  `.npmrc`, `.netrc`, `*.pem`, `*.key`, `id_rsa*`/`id_ed25519*`, `.DS_Store`, `Thumbs.db`, symlinks, anything that is
  not a regular file. `.gitignore` is not read: a teammate's file could hide files from the team without anyone
  noticing. A fixed list keeps the rule visible (one table, one test).

### Media and size split (decision 5)

- **Into git:** files up to 5 MB, except media.
- **Plain team files, not in git:** pictures, video and audio (the media extensions of `BINARY_EXT`,
  `server/src/team-files/service.ts`) over 1 MB, and any file over 20 MB. They are sent with the existing chunked
  uploads and received with the existing download route, and kept in the same sync list by sha256. They get the
  normal version history; "both changed" keeps both (above).
- **Caps per sync folder:** 1 GB of git history, 20,000 files. Over a cap the send is refused with one plain line,
  and the files stay on the computer. Storage counts toward the team's plan.
- **The very first send** of a large folder goes in several requests of at most 45 MB (the server's body limit).

### First link

- Team folder empty: the computer's files are sent.
- Computer folder empty: the team's files are received.
- Both hold files: one question, the only new ask (`docs/ASKS.md` entry `desktop.sync.first`): "This folder and the
  team's Promo folder both have files." **Combine** (default: the AI resolves differences as above) / **Use the
  team's files** (the computer's files move to "Promo (before linking)" next to it). / "이 폴더와 팀의 Promo 폴더에
  모두 파일이 있어요." **합치기** / **팀 파일 쓰기**. No Always: it happens once per folder.

## Always allow and the #918 git findings

- The sync is the app's own action, never a `terminal_run`. It is not shown on the pane bar, matches no rule and has
  no Always. The AI cannot start it, stop it or change where it goes.
- **No remote to redirect:** the address is built each time from the team window's origin and the sync id the server
  returned for this chat. Nothing is read from the folder or from any file the AI's terminal can write. The request
  uses the team page's session, so it reaches only this team server.
- **No `.git` in the folder:** `git pull`, `push` or `checkout` in an AI tab neither see nor change the sync. The
  #918 restrictions (exact rules for pull, push, checkout; addresses always asked) stay as they are.
- **The sync runs nothing:** no hooks, no filters, no package scripts, no program from the folder.
- What one teammate sends (for example `package.json` scripts) runs on another's computer only through that person's
  own run and rules: the same as #918 (g), "what a `package.json` script does is the folder's own". The help line for
  Always allow gains: "Files in a synced folder can come from teammates."

## Git is installed automatically; nobody installs it by hand

- **Servers need no git.** The repo code is JavaScript in the server bundle. For the record, where system git is today:
  - install-linux.sh default and the hosted image: yes (`devenv` group, install `default`,
    `scripts/system/packages.json`);
  - Windows WSL (`scripts/windows/install-wsl-server.ps1` runs `install-linux.sh install`, not `--minimal`): yes;
  - `install-linux.sh --minimal`: no (only `always` groups);
  - Docker image (`docker/Dockerfile`: `minimal docker` plus optional fonts/browser/video): **no**;
  - office Mac (`scripts/install-macos.sh`): **no**, only Apple's stub that opens the Xcode tools installer.
  So `packages.json` does not change.
- **Computers need no git.** Three ways were compared:
  - (a) A pinned git binary in the desktop app (as GitHub Desktop's dugite-native): about 30–40 MB per platform,
    every binary in git's `libexec` signed and notarized on macOS, a per-platform download with version and sha256 in
    `packages.json`, GPLv2 notice next to AGPL. Full git, but the largest build and signing change in the app.
  - (b) isomorphic-git on the computer: no binary, but its merge is limited and slow on large trees, and a `.git` or
    gitdir would sit next to the person's folder.
  - **(c) chosen: no git on the computer at all.** The server does every merge; the computer only sends and receives
    files against a hash list. Nothing to install, sign or keep updated, the same on macOS, Windows and Linux, and the
    AI never needs git in the terminal, because it resolves conflicts with its file tools on the team folder.
- The person's own terminal is not changed: nothing is added to its `PATH`.

## Windows and fish

- The sync is app code, not a shell line, so the shell (PowerShell, fish, zsh) does not matter.
- **Windows names:** a received path that Windows cannot hold (`CON`, `NUL`, `aux`…, `<>:"|?*`, a trailing dot or
  space, more than 260 characters, two names that differ only in case) is not written; one line lists them: "2 files
  can't be saved on Windows: …". They stay on the server untouched; the computer never sends a delete for them.
- **Bytes as they are:** no line-ending conversion. The executable bit is kept from macOS and Linux sends; a file sent
  from Windows keeps the mode it had in `main`.

## Free-team sleep and an offline computer

- A sync happens only inside an AI run, and an AI run happens only while the server is awake. Sync requests are
  signed-in requests, so they count as use while they last (`activity.ts`), and media chunks each count. No sync
  request is made by itself, so a left-open app never keeps a team awake.
- **Computer offline or the server unreachable:** the run still goes (it is the person's own folder) and the tool
  result says "Not synced: the team server can't be reached". Local changes are sent at the next run. Every send is
  one atomic step on the server (the root's lock and a compare of `main`), so a dropped connection leaves either the
  old or the new state; chunked media uploads resume.
- **Server restored from a backup:** the folder is the truth. The next sync takes a team snapshot; a computer whose
  `base` is unknown to the repo sends its files as a change against the current `main` (handled like "Combine").

## Backup

- `.system/git/` is in the team archive with the rest of `.system` (`backup.ts`). Object files never change once
  written, so the incremental archive copies only new ones. Refs are written last (temp file plus rename); the backup
  takes the root's lock while it reads a repo's `refs/` so a ref never points at an object the archive missed.
- The team export zip leaves `.system` out, as today: the export has the files, not the history.
- isomorphic-git has no garbage collection. A weekly job rewrites each repo into one pack of what `main` reaches
  (old packs removed after the next backup holds the new one).

## What people see

Lean: no new buttons. The pane's existing folder button and one status line.

- **Pane, under the folder name:** "In step with Projects ▸ Promo · 2 min ago" / "프로젝트 ▸ Promo와 맞춰짐 · 2분 전".
  Read-only: "Receive only". Off: the plain reason (above).
- **The run's step, seen by everyone in the chat:** "Got 3 changes from the team · sent 5" / "팀 변경 3개 받음 ·
  5개 올림". A conflict: "Dion and Raka both changed index.html. Trina combined them." / "Dion님과 Raka님이
  index.html을 둘 다 바꿨어요. 트리나가 합쳤어요."
- **History:** the Files screen's version history of each file, with "Dion (from computer)" / "Dion (컴퓨터에서)" as
  the saver. Restoring a version there is a team-folder edit and reaches computers at their next sync.
- Never shown: git, commit, branch, merge, push, pull. All text in the five app languages
  (`desktop/src/common/i18n.ts` and the server's i18n table; no Korean literals in server code).

## Scope

- **PR 1, server (minor):** migration 704, `server/src/sync/` (repo store, snapshots, merge, apply through
  `TeamFiles`, pending conflicts, the `sync:conflicts/` place), the three routes in `shared/src/api`, permission and
  cap checks, audit, backup lock, weekly repack, NOTICE for isomorphic-git and node-diff3. No UI. Decision file
  `docs/decisions/20261202-folder-sync-hidden-git.md`.
- **PR 2, desktop (minor), project chats, shared and "Only me":** `desktop/src/main/folder-sync.ts` (send, receive,
  hash list, mutex), the hooks in `terminal_run`, the pane status line, the first-link question, media through the
  existing chunked upload and download, Windows name rules, i18n, `docs/ASKS.md`, `changes/folder-sync.md`. The
  heavy-jobs prompt line of #919 gains "a synced folder already has the project's files; `terminal_files` is for
  other files". Solo project chats are in this PR: they use the project folder, so there is nothing extra.
- **PR 3 (minor), solo chats without a project, and chats shared by name:** `users/<me>/Synced/<title>/`, the move to
  `shared/<title>/` when such a chat is shared, rules kept in step with the chat's people, and "Undo this run" on the
  run's step (puts back the versions the run's sync replaced, as one Files change; the owner's "undo AI changes").
- **Out:** room side chats; phone and web (they have no terminal); syncing without an AI run; selective sync of
  subfolders inside a linked folder; showing a project-wide timeline.

## Steps

1. After #918/#919 merge: branch `feat/folder-sync-server` from fresh dev; check the migration number; PR 1.
2. `feat/folder-sync-desktop` on dev with PR 1; PR 2; desktop e2e and the Mac/Windows jobs before queueing.
3. `feat/folder-sync-solo`; PR 3.
4. Each PR goes into the day's batch, never queued alone.

## Decisions

- New: `docs/decisions/20261202-folder-sync-hidden-git.md` (PR 1): the repo per sync folder on the team server, no git
  on computers, the server merges, the AI resolves conflicts with its file tools, media as team files, the folder per
  chat kind and the move on sharing.
- Changes: [20261201-terminal-shared-heavy-jobs](../../decisions/20261201-terminal-shared-heavy-jobs.md) (on #919):
  "there is no folder sync" no longer holds for linked project folders.

## Risks

- **Migration 704:** re-check the highest number on dev and open PRs before pushing PR 1.
- **Permissions:** a "Limit access" folder inside a sync folder turns sync off (fail closed). Every send re-checks
  per path. A guest's sends use guest caps. The `shared/<title>` folder rules must follow the chat's people in the
  same transaction as the audience save (PR 3).
- **Security:** no remote, no `.git`, no program run by the sync; secrets list never sent. A teammate's `package.json`
  is still code that the next person's own run executes (stated in the Always help line, as #918 (g)).
- **Clobbering:** the server applies only under the root lock after a fresh team snapshot; the computer writes only
  files it has not changed since the last sync.
- **Performance:** isomorphic-git on large trees; caps (20,000 files, 1 GB) and the media split keep repos small.
- **Five languages, desktop only:** phone and web unchanged.

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`.
- PR 1, `tests/unit/b-sync-*.test.ts`: link and refusal for no read, read-only, guest outside their project, a
  "Limit access" folder inside; send applies with versions and actor `via: 'sync'`; delete to trash; team snapshot
  picks up a Files-screen edit; clean merge; text conflict → pending, `sync:conflicts/` readable only by that chat's
  turn, finish after the AI writes; binary conflict keeps both; pending dropped after 24 h leaves a version; caps and
  storage refusals; secrets list, symlinks, `.git`, skills folders refused; access lost between two calls refused;
  backup includes `.system/git` and the lock holds refs; repack keeps `main`; migration 704 up.
- PR 2, `tests/unit/e-folder-sync.test.ts` and `desktop/e2e/folder-sync.spec.ts`: sync before and after a run, none
  without a run; a file changed during the run is not overwritten; nothing written into the folder but the project's
  files; the address cannot be changed from the folder; Windows name table; media through chunks; offline result
  text; two people in one shared chat, each on their own computer (two app profiles), a conflict resolved by the AI;
  the AI's tool result names the conflict; Codex and API engines get the same result text.
- PR 3: solo folder in `users/<me>/Synced/`; sharing by name moves it to `shared/<title>` with versions and repo kept;
  audience change updates the rules; creator deleted: folder and repo stay; "Undo this run".
- Real use before "done": two computers, one HyperFrames project, a render on each, on qa.trina.app.

## Open questions for the owner (one recommendation each)

1. **A chat shared by name: where does its folder go?** Recommended: `shared/<chat title>/`, limited to the chat's
   people (alternative: ask each time for a group folder). Why: one rule, nothing to choose, survives the creator
   leaving.
2. **Size line for media out of git:** recommended media over 1 MB and any file over 20 MB; history cap 1 GB per
   folder. Change only if real projects hit it.
3. **A conflict the AI leaves unfinished for 24 h:** recommended keep the team version and keep the computer's as an
   earlier version (no notice). Alternative: a notice to the sender.

## Result

Filled in at the end.
