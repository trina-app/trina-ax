# Desktop terminal: a chat's folder kept in step with the team server, history in a hidden git there

- Date (UTC): 2026-12-02 07:56; revised the same day after a product and a security review, with the owner's
  decisions, and after review 2 (claims against code, security probes on git 2.49). See "Review history".
- Branch: `plan/terminal-project-git` (this plan). Code: see "PR split". Everything starts after #918 and #919 are on
  `dev`. Both are still open (not merged). Same files: `desktop/src/main/terminal.ts`,
  `desktop/src/common/terminal-rules.ts`, `server/src/chat/terminal-tools.ts`, `server/src/chat/terminal-files.ts`.
- Status: draft. Four open questions for the owner (see the end).
- Where: server (files, chat, system), web (Files), desktop (E). Why: the owner's decisions of 2026-12-02 on several
  people working on one code-made video project (HyperFrames) from their own computers through shared chats (see
  docs/REPOSITORY-RULES.md). Code owner: pras. Product owner: Dion.
- Version impact: minor for each PR (per PR below). The `packages.json` change makes the release that carries PR 0a a
  root update (docs/RELEASE-CI.md). Old apps never call the new routes; a new app sees 404 on an old server and keeps
  today's plain folder.

## Goal

Marketing videos are now code: HTML/JS projects plus media. Several people work on one project from their own
computers in a shared chat. Today the only bridge is `terminal_files` (#919, `server/src/chat/terminal-files.ts`): it
copies single files and never overwrites ("name (2)"), so versions tangle. #919's decision file
(`docs/decisions/20261201-terminal-shared-heavy-jobs.md`, only on #919's branch until it merges) lists folder sync
under "Left out".

After this work the folder a project is linked to on a person's computer is kept in step with the project's team
folder around every AI terminal run. Two people's changes to one file are combined by the AI. The team can see who
changed which files together and put the whole project back to an earlier point. People never see or type git.

## Owner decisions

1. Non-developers never see or type git.
2. **A hidden git repo on the team's own server**, next to the team files, per synced folder. No outside service. Same
   folder permissions as team files (read = receive, edit = send). The same on self-hosted servers. In the team backup.
   Why (owner, 2026-12-02): whole-project version management: put the whole project back to a point in time, and see
   who changed which files together. **One sync = one commit** authored as the person, with a plain-words message.
   File versions are still written through Files as before.
3. Commands run only on the sender's own computer. Shared chats never run on the chat owner's computer.
4. The app updates the folder before an AI terminal job and sends changes after it. The AI merges conflicts; only
   cases it cannot resolve ask people.
5. **Not merged, kept as plain team files:** pictures, video and audio over 1 MB, and any file over 5 MB. Files over
   20 MB keep only their latest version. Renders are sent but never downloaded to other computers automatically.
6. History is shown in the Files screen's earlier-versions style, never as git.
7. Shared chats first; solo chats use the same mechanism quietly.
8. No new server port: the existing https connection and the desktop app's sign-in.
9. Lands after #918 and #919.
10. The synced folder is one everyone in the chat can open (project folder, a `shared/` or group folder), never the
    chat owner's personal folder for a shared chat. Solo chats use the personal folder.
11. **A solo chat shared by name:** its folder moves to `shared/<chat title>/`, limited to the chat's people, with rules
    managed by the chat. *Review 2: moved to "Later", pending owner question (a).*
12. **Code pulled from others:** if a sync brought another person's change to a non-media file, the next run a rule
    would allow asks once, with no Always on that question; media-only changes keep the rule. This **narrows Rule A**
    for code that came from someone else (Rule A, #918 (g)). *Tightened by review 2: any received byte change that
    this computer did not send itself counts, whoever the author is (see "Received code and Always allow").*
13. **Developer projects:** when linking a folder the person can choose "Connect a GitHub repository" instead. GitHub is
    then the sync, Trina's sync never touches that folder, and the AI uses real git in the terminal under #918's exact
    rules for pull, push and checkout. "Export a Trina project to GitHub" is later (listed only). *Review 2: moved to
    "Later", pending owner question (a).*

## What is there today (origin/dev `4b7d8041c`)

- **Projects and folders.** `projects.folder_path` (`server/migrations/001_init.sql:49`). Who sees a project's chats
  = who can read its folder (`canSeeProject`, `server/src/chat/projects.ts:50`; `server/src/chat/shared.ts` header).
  A personal project (`users/<id>/…`) never shares its chats (`isPersonalFolder`, `projects.ts:27`).
- **Folder moves change `projects.folder_path`:** a folder move and a trash restore rewrite it
  (`server/src/team-files/service.ts:868`, `:2390`, `:2401`). A stored copy of a folder path goes stale.
- **Chats shared by name** have no project and no folder (`chats.people_shared_at` + `chat_audience`,
  `server/src/chat/store.ts:30`, `server/src/chat/people-share.ts`).
- **Personal folders cannot carry rules** (`server/src/admin/access-rows.ts:47`). A deleted account's personal folder
  goes to the owner's archive or is deleted (docs/DECISIONS.md, "Deleting is as heavy as before"); their shared chats
  go after the chat trash days (`server/src/chat/chat-lost.ts`).
- **Permissions:** `authorize()` (`server/src/policy/authorize.ts`) with `RuleSet` (`server/src/policy/access.ts`):
  additive rules plus "Limit access" folders (`limitedAt`); rule rows carry an `origin`. Invariant 7
  (`server/src/policy/invariants.ts:34`): `origin` only on person rules; `convert-additive.ts:119` prefers a rule with
  an origin. Guests read one project.
- **`TeamFiles`** (`server/src/team-files/service.ts`): `Actor` is `{ userId; turnId? }` (`:78`); methods take
  `(userId, …, { turnId, tool })`; `via` is only a file-event detail. `save()` (`:330`) takes text and `baseSha` and
  refuses a stale base; there is no per-file lock and no conditional binary write.
- **Versions:** each overwrite keeps the old bytes in `.system/history` and a `file_versions` row (`saveVersion`,
  `server/src/files/store.ts:230`); the Files screen shows "Version history" per file (`web/src/pages/Files.tsx`,
  `files.history`). Conflict copies: `conflictCopyName` (`server/src/files/store.ts:268`), format
  "name (Conflict copy - Person 2026-12-02 14.05).ext", localized.
- **Place prefixes:** `shared/src/places.ts` reserves `chat:` and `room:` (`RESERVED`) and parses them with
  `parsePlace`. (`server/src/files/virtual.ts` is not where places are defined.)
- **Hash manifests** for the server's dev environment: `server/src/devenv/snapshot.ts` (`SKIP_NAMES`,
  `SNAPSHOT_MAX_FILES` 20,000, hash again when size, mtime, ctime or inode changed) and `server/src/devenv/track.ts`
  (one box command per project at a time; an outside edit during a command becomes a conflict copy).
  `openFilePath` (`snapshot.ts:34-38`) works only under Bun (`/proc/self/fd` or Bun's `/dev/fd` realpath); it returns
  null under Electron or Node and has no Windows path. `snapshot.ts` imports server-only `./srt/placeholders` and the
  `SnapshotStore`.
- **`SKIP_NAMES`** includes `dist` and `build`; `server/src/system/regenerable.ts` keeps them as results.
- **`.system` is already hidden from the run sandbox:** `server/src/devenv/srt/access.ts:68` and
  `server/src/devenv/srt/config.ts:289`.
- **Backup** archives `.system` incrementally by size and mtime (`server/src/system/backup.ts` header); local
  retention 14 days (`BACKUP_RETENTION_DAYS`). On hosted servers the off-site copy is the real backup; its retention is
  set outside this repo.
- **Storage use** (`server/src/system/storage.ts:28-31`) has categories (team, rooms, history, trash, backups, …);
  none for `.system/git`.
- **Content leaves the team for good** in: `server/src/auth/sweeper.ts` (account deletion),
  `server/src/chat/project-delete.ts`, the `TeamFiles` trash purge and trash expiry, `server/src/skills/share.ts`,
  `server/src/devenv/jobs.ts`.
- **System git today** (`scripts/system/packages.json`, group `devenv`, install `default`): install-linux.sh default,
  the hosted image and Windows WSL (`scripts/windows/install-wsl-server.ps1` runs `install-linux.sh install`) have it;
  `install-linux.sh --minimal` and the **Docker image** (`docker/Dockerfile`: groups `minimal docker` plus optional
  `google-apps`, `office-view`, fonts, browser, video) do **not**. Macs: `scripts/install-macos.sh` is the sudo `.pkg`
  team-server installer; the **office Mac** is `scripts/office/office-install.sh`, per user, no sudo (`:92` refuses
  root); `scripts/dev-env/srt/install-srt-mac.sh:105-106` already detects the Command Line Tools' git. A Mac without
  the Command Line Tools has only Apple's `/usr/bin/git` stub.
- **Desktop to server:** the team page's session (`app.webContents.session.fetch`, `desktop/src/main/app-window.ts`
  `chatProject`); POSTs need the CSRF header (`server/src/http/middleware.ts:285`). `SMALL_UPLOAD_MAX` is 50 MiB
  (`shared/src/api/common.ts:33`); the body cap is 51 MiB (`server/src/main.ts:220`); larger files use 8 MB chunked
  uploads.
- **The terminal (#918/#919, open):** `folder()` falls back to the home folder with `chosen: false`; the AI's run
  returns once the output settles (`settle()`), while a render keeps running for minutes. `decide()`
  (`desktop/src/common/terminal-rules.ts:736-748` on #919's branch): `changedBefore` blocks only `*` rules after a
  changing part; two exact Always rules in one line both run.
- **Sleep:** the Free plan is back on prod since 2026-12-01 (1 vCPU, sleeps after 20 min idle). A signed-in request
  counts as use; the control plane wakes a sleeping server (`server/src/system/activity.ts`).
- **Migrations:** highest on dev is `703_g_problem_reports.sql`; open PRs #935 and #681 use other numbers. This work
  takes **704**; re-check before pushing PR 1a.

## The design

- **The team folder stays what people see; the hidden repo records whole-project points.** One bare repo per synced
  folder at `.system/git/<syncId>.git`, branch `main`, invisible to the Files screen and the AI's file tools
  (`hiddenEntry`) and to the run sandbox (`.system` is hidden there already).
- **The computer runs no git.** It keeps a manifest `{commit, files: path → size, mtimeMs, sha256}` of what it last
  synced, sends changed files with that commit as their base, and receives files. Nothing to install on people's
  computers; the same on macOS, Windows and Linux.
- **The server runs git** for commits, merges, repacks and history rewrites.
- **Commits:**
  - a computer's send = one commit, message in plain words: "5 files changed on a computer" (the run's command is not
    in the message);
  - changes made in the team folder (Files screen, the server AI, uploads) since the last commit = one commit taken
    when the next sync starts;
  - **author** = the person's user id as `<userId> <userId@users.invalid>` (never a name or an e-mail address; a team
    commit by several people lists their ids in a trailer). Names are read when the history is shown, so a renamed
    person shows the new name and a deleted one shows "Former member" / "이전 멤버". The plain sentence people see
    ("Dion changed 5 files on their computer" / "Dion님이 컴퓨터에서 파일 5개를 바꿨어요") is built at read time.
- **Refs:** `refs/heads/main` is the folder's line; `refs/pending/<pendingId>` holds a computer's commit while its
  conflict waits (deleted when the `sync_pending` row closes). The repo's refs are the source of truth;
  `sync_roots.head` is only a cache, refreshed from the ref on every read under the lock.
- **The synced folder is keyed by id, not path:** `sync_roots` stores `project_id` (and the folder's id for a
  subfolder link); the path is read from the project or folder at each call. `TeamFiles` moves and trash restores
  (`service.ts:868`, `:2390`, `:2401`) therefore need no follow-up; a test moves a linked folder and syncs again.
- **Tree rules, one check for every tree** (`validTree`, used before any tree is committed or written out: a computer's
  send, a team-side commit, a merge result, a restore point, a purge rewrite): `git ls-tree -rz` and every entry must
  be mode `100644` or `100755` (never `120000` links or `160000` submodules, never a tree that is not a folder), its
  path must pass the exclusion table, the bad-path rules and the `foldKey` collision check. A tree that fails is not
  written; the sync stops with a line and an audit row.
- **Team-side commits use the same filters as computer sends:** regular files only (symlinks, hard links and
  special files are left out), modes `100644`/`100755` only, the same exclusion table, fold collisions refused.
- **File versions are still written, through named `TeamFiles` methods:** every change the server accepts goes into
  the team folder as the sender, with `(userId, …, { turnId, tool: 'sync' })` (file event detail `via: 'sync'`):
  - text: `save(userId, rel, content, baseSha)` with the hash from `main` as `baseSha`; a refused base = keep both;
  - binary (new in PR 1a): `writeIfUnchanged(userId, rel, bytes, baseSha, { turnId, tool })`, the same check for
    bytes, under the repo lock;
  - conflict copies are named by `conflictCopyName(original, person)`: "index (Conflict copy - Raka 2026-12-02
    14.05).html".
- **One walk code, two safe reads.** PR 0b moves only the walk and the skip and exclusion rules from
  `server/src/devenv/snapshot.ts` to `shared/src/manifest/` (no `./srt/placeholders`, no `SnapshotStore`, no
  `openFilePath`). `openFilePath` and `readInside` stay on the server. The desktop app gets its own safe read
  (`desktop/src/main/sync/read.ts`): open with `O_NOFOLLOW`, then `fstat` and compare device and inode with the walk's
  `lstat`; on Windows, open with `FILE_FLAG_OPEN_REPARSE_POINT` semantics (refuse a reparse point) and compare the file
  id from the open handle with the walk's.

### Git on the server: system git, installed by the one list

- **Chosen: system git (2.38 or newer), not isomorphic-git.** `git merge-tree --write-tree` gives a real three-way
  merge with rename detection and a conflict list without a working tree; `git gc`, `fsck`, `commit-tree` and
  `bundle` are needed for nightly upkeep, purge and backup, and isomorphic-git has none of them. Debian 12 ships 2.39,
  Ubuntu 24.04 2.43, the Command Line Tools 2.39 or newer.
- **`scripts/system/packages.json`:** `git` moves from the `devenv` group to `core` (install `always`), so the Docker
  image, `--minimal`, WSL and hosted servers all get it. `tests/unit/system-packages.test.ts` follows. Its own PR
  (PR 0a, root update, with the release owner).
- **Macs (not in `packages.json`):** git is found only at `/Library/Developer/CommandLineTools/usr/bin/git`, with the
  same check as `install-srt-mac.sh:105-106` (that file is executable) plus `xcode-select -p` and that binary's
  `--version`. The server never calls the `/usr/bin/git` stub (it opens a dialog or exits 69; exit 69 counts as "no
  git"). Three installers:
  - `scripts/install-macos.sh` (sudo `.pkg`): detects, and may run `softwareupdate` for the Command Line Tools, best
    effort, 20-minute limit;
  - `scripts/office/office-install.sh` (per user, no sudo): detects only; if missing, it prints one line
    ("Project sync needs Apple's Command Line Tools: run xcode-select --install") and goes on. No `softwareupdate`, no
    root;
  - `scripts/dev-env/srt/install-srt-mac.sh`: unchanged; its detection is the one reused.
- **Until git is there** (an old kit, a failed install, an office Mac without the tools) the sync is off with one line
  for admins in Settings › System: "Project sync needs git on the server; run repair." Nothing else breaks.
- **How git is run** (`server/src/sync/git.ts`, one function, every call goes through it):
  - **Environment:** an empty environment plus only `PATH` (fixed), `HOME` (an empty server folder), `LANG=C`,
    `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_ATTR_NOSYSTEM=1`, `GIT_NO_REPLACE_OBJECTS=1`,
    `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`. Nothing inherited: no `GIT_DIR`, `GIT_CONFIG_PARAMETERS`,
    `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_EXEC_PATH` or other `GIT_*` from the server's own environment.
  - **Config:** `gitEnv()` from `server/src/devenv/srt/git-guard.ts` already sets `GIT_CONFIG_COUNT` with its pairs
    (hooksPath `/dev/null`, fsmonitor off, no credential helper, no signing, `protocol.ext.allow=never`,
    `safe.bareRepository=explicit`). The runner **appends** its pairs to that one list and sets the count once (never
    a second count): `protocol.allow=never` (no remote at all), `core.attributesFile=/dev/null`, `attr.tree=` the
    empty tree (`4b825dc642cb6eb9a060e54bf8d69288fbee4904`, so no `.gitattributes` in history is read),
    `gc.auto=0`, `maintenance.auto=false`, `merge.renameLimit=1000`, `diff.renameLimit=1000`, `pack.threads=1`,
    `pack.windowMemory=64m`, `core.bigFileThreshold=5m`, `core.packedGitWindowSize=16m`,
    `core.packedGitLimit=128m`.
  - **`attr.tree` needs git 2.43 or newer** (git's release notes; `--attr-source` came in 2.41); older git, such as
    Debian 12's 2.39, ignores it with no error. The runner reads `git --version` at start; below 2.43 it also refuses any tree with a `.gitattributes` entry (the exclusion table already does) and
    states the version in Settings › System.
  - **Arguments:** always `--git-dir=<absolute repo path>`; listings with `-z`; `--` before any path.
  - **Limits:** a timeout per call. Memory: a cgroup (`systemd-run --scope -p MemoryMax=`) on Linux where it is
    there, else the call's process group is killed when its RSS passes the limit. Not `prlimit --as`: pack files are
    mapped, so an address-space limit fails good calls; the pack window settings above keep the mapped size small.
    On macOS: own process group, killed as a group on timeout or memory. One writer per repo at a time.

## Where the synced folder sits

| Chat | Synced folder | Who can open it |
|---|---|---|
| Team project chat, shared or "Only me" | the project folder, or a subfolder chosen when linking | the project's people (`canSeeProject`): the chat's people by construction |
| Chat in a personal project | that personal project's folder | its owner only (its chats are never shared) |
| Solo chat, no project | not synced in v1 (Later) | |
| Chat shared by name, no project | not synced in v1 (Later, owner question (a)) | |
| A room's side chat | not synced (later) | |

- **No access, no sync:** "You can't open this chat's folder (Projects ▸ Promo), so your computer can't get its
  files. Ask Dion for access." / "이 채팅의 폴더(프로젝트 ▸ Promo)를 열 수 없어서 컴퓨터로 파일을 받을 수 없어요. Dion님께
  권한을 요청하세요." Read-only people receive only: "You can view this folder but not change it, so changes here stay
  on this computer." / "이 폴더는 볼 수만 있어서 여기서 바꾼 내용은 이 컴퓨터에만 남아요." **Guests are refused at
  link** in this version.
- **A "Limit access" folder inside** is left out of the sync and out of the repo for everyone: "Promo/finance has its
  own access and isn't synced." Checked again on every call; a folder that becomes limited later is purged from the
  repo (see "Purge").
- **The chat owner leaves the team:** project folders are the team's; nothing changes. A personal project's folder
  follows the personal folder (archive: the repo goes with it; delete: the repo is deleted).

## Linking a folder

v1 links only in Trina mode: one sheet, "Keep in step with the team" / "팀과 맞추기". `sync_roots.mode` stays in the
table (value `trina`) so GitHub mode can come later without a migration. GitHub mode is under "Later".

## When the app syncs

Only around AI runs and turns, never on a timer: a left-open app never keeps a sleeping team awake.

1. **Turn start:** when a turn starts from a desktop app that has the chat's folder linked, the server asks that app
   (the sender's, through the terminal channel) to sync before the AI starts. A 10 s wait, then the turn goes on and
   says "not synced".
2. **Before a `terminal_run`, before the Run question and the rule match:** send, then receive. A text conflict:
   nothing is typed; the result says "combine first" and lists the files.
3. **When the AI's run returns** and **again when that tab returns to its prompt** (a render that ran for minutes):
   send. Not on `terminal_read` or `terminal_stop`: those only mark the folder "send at the next moment", so polling a
   long render does not use the send limit.
4. **Stable files only:** sent when size and mtime are equal in two checks about 2 s apart.

### Receiving on the computer

- **Never overwrite a local edit.** Before a received file replaces a local one, the app compares the local file's
  hash with its manifest. Different (an edit not sent yet: a read-only person, a failed send, an edit during the
  receive): the received file is written next to it as a conflict copy and the local file stays. The same for a
  received delete: a locally changed file is not trashed.
- **Hold received code while something runs in the folder.** While any app terminal tab whose folder is inside the
  synced folder runs a process (not at its prompt: a dev server, a watcher, a HyperFrames preview with hot reload, a
  render), received non-media files are held in the app's own folder and not written. The pane says "3 team changes
  wait until the preview stops" / "미리보기가 끝나면 팀 변경 3개를 받아요". They are written at the next sync moment with
  no running process. Media are written at once. This stops a watcher or hot reload from running a teammate's code
  with no click.
- **Editors are a risk this plan does not close:** an editor open on the folder (VS Code with a workspace's
  `eslint.config.js`, a Prettier plugin) may run received config files. The link sheet's help line says so; the
  exclusion table keeps `.vscode` and `.idea` out.
- **Safe writes (no link or junction on the way):** for every received write, delete or trash move, the app `lstat`s
  each parent from the synced root down; every parent must be a real folder (no symlink, no Windows junction or other
  reparse point) and on the same device. It writes a temp file in that parent, checks the parents again, then renames.
  If a parent fails, nothing is written there and the pane lists the path. A received delete moves the file to the OS
  trash only after the same check, so it can never trash a file outside the folder.
- **Trash:** received deletes go to the OS trash (Recycle Bin, Trash, `gio trash`). Where that does not work (network
  drives, OneDrive placeholders, exFAT, Linux without `gio`), the file moves to an app-held folder
  ("Trina sync trash", kept 30 days) and is never deleted outright.

## What can be linked, and what is never synced

- **Never the home fallback:** only a folder the person chose (`folder().chosen`). Refused: the home folder, `/`, a
  drive root, `~/Library`, `%APPDATA%`/`AppData`, the app's user-data folder, any folder holding one of those.
- **First send asks once:** "Send 412 files (85 MB) to Projects ▸ Promo?" / "파일 412개(85 MB)를 프로젝트 ▸ Promo에
  올릴까요?" **Send** / **Not now**. Both sides hold files: **Combine** / **Use the team's files** (the computer's files
  move to "Promo (before linking)"). Both choices set the "received code" flag (decision 12): the folder now holds
  bytes this computer did not send.
- **Large deletes ask once:** more than 20 % of the folder's files or more than 50 files: "Delete 63 files from
  Projects ▸ Promo too?" **Delete** / **Keep them on the team**. No Always. `docs/ASKS.md`: `desktop.sync.first`,
  `desktop.sync.deletes`, `desktop.sync.pulled-code` (decision 12).
- **One exclusion table, both directions** (`shared/src/manifest/exclude.ts`, one test). Each segment compared after
  stripping trailing dots and spaces and ignorable code points, with `foldKey` (NFKC, lower case,
  `server/src/policy/names.ts:45`). Excluded at any depth:
  - `.git` and every `.git*` name (`.gitattributes`, `.gitmodules`, case and Unicode variants), `GIT~1`;
  - `node_modules`, `.next`, `.venv`, `__pycache__`, `.cache`, `.turbo`, `.svelte-kit`, `.parcel-cache` (from
    `SKIP_NAMES`), `.env`, `.env.*`, `.env-*`, `.envrc`;
  - `dist` and `build`: **excluded by default** (each computer rebuilds them). This differs from the backup, where
    `server/src/system/regenerable.ts` keeps them as results, not as rebuildable. Owner question (c);
  - tool settings that run programs or hold tokens: `mise.toml`, `.mise.toml`, `.vscode`, `.idea`, `.npmrc`,
    `.yarnrc*`, `bunfig.toml`, `.netrc`;
  - keys: `*.pem`, `id_rsa*`, `id_ed25519*`, `*.p12` (not `*.key`: Keynote);
  - `.DS_Store`, `Thumbs.db`; `.system` at the folder's top (sends never write `<project>/.system/`);
  - refused (the send stops with a line): a name with `:`, an 8.3 short name (`~1`), a control character, a format
    character (Unicode `Cf`: bidi controls, zero-width marks), a Windows device name (`CON`, `NUL`, `COM1`…`COM9`,
    `LPT1`…`LPT9`) checked again after NFKC (`COM¹` folds to `COM1`).
- **Reading on the computer:** skip files with more than one link; the desktop safe read above; walk only folders
  whose realpath stays under the root; never follow a symlink.
- **Received paths:** refused when absolute, with a drive letter, `\`, `..`, an empty segment or NUL, or matched by the
  table. Name collisions after `foldKey` refused on every platform (APFS too). Windows-only bad names (`<>:"|?*`, over
  260 characters) are not written and are listed in one line.
- **Server:** `subfolder` through `parseInput`, no `..` or absolute paths, `authorize(read)` on project and subfolder.

## Server

- **Migration `704_c_folder_sync.sql`:** `sync_roots(id, kind 'project'|'folder', project_id, folder_id, mode 'trina',
  linked_by, head, bytes, purge_due, created_at)` (`head` is a cache of the ref; no stored folder path);
  `sync_pending(id, root_id, user_id, chat_id, turn_id, ref, conflicts_json, created_at, done_at)`;
  `sync_journal(id, root_id, kind, intended_commit, state, created_at)`; `sync_idmap(root_id, old_commit, new_commit)`
  (purge rewrites).
- **Routes** (existing session, CSRF header, no new port; rate limit per person and folder: link 10/min, send 30/min,
  receive 60/min):
  - `POST /api/sync/link {chatId, subfolder?}` → `{ syncId, mode, folder, head, canSend, leftOut }` or a plain
    refusal; guests refused;
  - `GET /api/sync/:id/changes?since=<commit>` → changed and deleted paths since that commit, text files as one zip
    stream; media as `{path, size, sha256, version}` (fetched with the existing download route, only on request);
    `since` is translated through `sync_idmap` first;
  - `POST /api/sync/:id/send` (zip, at most 45 MB per request, more as several) `{ base, changes, deletes, media:
    [{path, uploadId}] }` → `{ head, applied, conflicts, keptBoth }`; `base` translated through `sync_idmap`.
  - Every call re-checks read (write for send), the limited folders inside and the chat's visibility.
- **Zip caps on real bytes:** per entry 5 MB, total 45 MB, at most 5,000 entries; a larger expanded size than
  declared is refused; duplicate entry names and an entry whose central-directory name differs from its local header
  name are refused.
- **Media are decided by content, not by name.** A file counts as a picture, video or audio file only when its magic
  bytes say so (PNG, JPEG, GIF, WebP, MP4/MOV, WebM, MP3, WAV, …) **and** its extension agrees. SVG, HTML, XML and
  unknown content are code, whatever the name. A `.png` that is not a PNG is code.
- **Applying a send** (one lock per repo, shared with track.ts's per-project queue so a server dev environment command
  and a sync never interleave):
  1. Commit the team folder's own changes since `main` (same filters as sends, `validTree`).
  2. Build the computer's commit on `base` from the sent files; `validTree`.
  3. **Journal first:** write a `sync_journal` row with the intended commit and the list of file writes. After a crash,
     start-up finishes or rolls back each open row (a file whose hash already equals the intended one is done; the ref
     moves only when every write is done).
  4. `base` == `main`: each file is one conditional write (`save` with `baseSha` for text, `writeIfUnchanged` for
     binary): written only if its hash still equals `main`'s, else kept both. Then move `main` (compare-and-swap on
     the ref).
  5. Otherwise merge with `git merge-tree --write-tree -z --name-only` in a worker with a 10 s limit; text files over
     512 KB or 20,000 lines that both sides changed are not merged (keep both).
     - **Before `validTree`:** a file/folder conflict, a rename/rename or rename/delete conflict, or any merged path
       that is in neither side (git invents names such as `name~<commit>`) is turned into keep-both from the two
       sides' own trees; a `120000` entry from either side fails the send. Then the merged tree passes `validTree`.
     - Clean: write the merged files as in 4, merge commit with both parents.
     - Text conflicts: clean files are written now; the computer's commit is kept at `refs/pending/<pendingId>`; its
       conflicting versions with markers are shown to that chat's turn at `chat:sync/<pendingId>/<path>` (a new
       place kind in `shared/src/places.ts`, parsed by `parsePlace` under the existing `chat:` prefix), text marked
       as data, not instructions; a `sync_pending` row. The AI writes the combined files into the team folder with its
       usual edit tool; the next sync commits them as the merge (parents: team commit and the pending ref) and
       deletes the ref. Left 24 h: the team version stays, the computer's becomes a conflict copy, the ref is
       deleted, and the chat gets one step line: "Raka's changes to index.html are kept as index (Conflict copy -
       Raka 2026-12-02 14.05).html."
     - Binary or media both changed, or the merge timed out: keep both, named by `conflictCopyName`.
  6. **Moves:** a delete and a create with the same sha256 in one send are one Files move. Rename detection in the
     merge stays at `renameLimit=1000`; a send with more than 1,000 added and deleted paths is merged with rename
     detection off (`--no-renames`), so the 10 s limit holds on 1 vCPU.
  7. **Edit against delete:** the edit wins on either side.
  The AI asks people only when it cannot tell which change is wanted, in its answer.
- **Media and size (decision 5):** media over 1 MB (by magic bytes) and any file over 5 MB are never in the repo; they
  go through the chunked uploads as plain team files and are listed, not downloaded, on other computers ("2 new
  videos on the team", fetched with one press). Files over 20 MB sent by sync keep only their latest version.
  **Render frames:** a send with more than 200 new pictures under 1 MB in one folder sends them as media (out of the
  repo), so rendered frame folders do not fill the repo.
- **Size cap:** 1 GB of repo per synced folder (media are out, so this is code and text); over it a send is refused
  with one line and the files stay on the computer. **Way out:** an editor of the folder sees "Start the history
  again" in the folder's Version history dialog: a re-root (the folder now as one commit, old points gone, said
  plainly before the press). Repos count toward the plan's storage (`assertStorageRoom`) and show as their own
  category, "project history", in Admin › System (`server/src/system/storage.ts`).
- **Nightly upkeep:** `git repack --geometric=2 -d` per repo after the nightly backup, under the repo's lock.
  Unreachable objects are pruned (`git prune --expire=now`) only on nights with a purge for that repo, under the lock.
- **Backup (consistent under the lock):** per repo the backup takes the repo's lock and writes `git bundle create
  <id>.bundle --all` into the backup set; the lock is held only for the bundle (seconds for code-size repos). The live
  `.system/git/` folder is left out of the file walk (`server/src/system/backup.ts`), so a repack, prune or swap during
  the walk cannot give a broken copy. Restore unpacks each bundle with `git clone --bare --mirror`. The team export zip
  leaves `.system` out as today.

### Purge

When content leaves the team for good, the repo must drop it too. The goal stays the owner's: deleted content leaves
history, and other restore points stay.

- **Triggers** set `purge_due` with `(path, sha256)` pairs, only when that blob is in the repo: account deletion
  (`server/src/auth/sweeper.ts`), project deletion (`server/src/chat/project-delete.ts`), the `TeamFiles` trash purge
  and trash expiry, a version purge, `server/src/skills/share.ts` and `server/src/devenv/jobs.ts` where they remove
  team files for good, and a folder becoming limited.
- **At once, before the rewrite:** `purge_due` paths are left out of `changes` answers and refused as restore
  sources from the moment they are set, so no computer receives purged content while the rewrite waits.
- **The rewrite (PR 1c), nightly, under the lock:**
  - Purge by `(path, hash)`: drop a tree entry only when its path and blob both match a purge pair. Drop the blob
    only when no remaining tree entry in any commit uses it (two files with the same bytes: the live one keeps it).
  - Rebuild with `git mktree` and `git commit-tree` from the oldest commit up, each commit keeping its author, time
    and message (a commit that only touched purged files reads "Files removed for good" / "영구 삭제된 파일"). Not
    `fast-export`/`fast-import` with a line filter: that keeps blob stanzas and breaks binary data.
  - Write every `old → new` commit id to `sync_idmap`. The new repo passes `git fsck` and `validTree` on `main`.
  - Every computer's `base` and `since` are translated through `sync_idmap`, so a rewrite does not force a combine.
  - **Crash-safe swap:** write `<id>.git.new`, then a finished marker in it; rename `<id>.git` → `<id>.git.old`,
    `<id>.git.new` → `<id>.git`, then delete `.old`. Start-up recovery: a `.new` without the marker is deleted; a
    `.new` with the marker and no `<id>.git` is rolled forward (renamed to `<id>.git`, `.old` deleted); an `.old` next
    to a good repo is deleted; an `.old` alone with no finished `.new` is renamed back.
- **Base unknown** (no id map entry: an old computer, a re-root): the computer sends only files whose hash differs
  from **its own manifest** (its own edits), as changes with no base (text: the AI combines; binary: keep both).
  Files the computer holds that the team no longer has and that it did not change are moved to its trash, never sent.
  A purged file therefore never comes back from a computer.
- **If the full rewrite does not fit v1** (owner question (b)): re-root (a new repo whose first commit is the folder
  now, "History restarted because files were permanently deleted" / "파일이 영구 삭제되어 기록을 새로 시작했어요") only for
  account deletion and a folder becoming limited, and batch trash-expiry purges into one weekly re-root. This loses
  restore points older than the re-root; the Version history list says so.
- **Backups** still hold the purged bytes until their retention ends: 14 days locally (`BACKUP_RETENTION_DAYS`). On
  hosted servers the off-site copy is the real backup and its retention is set outside this repo; the purge notice in
  Settings uses the off-site number (owner question (d)).
- **The server's dev environment** (track.ts): a sync apply records its writes as outside edits during a box command,
  so the existing conflict-copy rule applies.
- **Audit:** `sync.send`, `sync.receive`, `sync.restore`, `sync.rewrite`, `sync.reroot` (counts, sizes, chat, turn; no
  file names, no content).

## Whole-project history and restore (web)

No new pile of buttons: the folder's existing menu on the Files screen gets one entry, **Version history**, the same
words and dialog as a file's (`files.history`, `web/src/pages/Files.tsx`), shown only for a synced folder.

- **The list:** one row per point, newest first: "Dion · 5 files · today 14:02" / "Dion · 파일 5개 · 오늘 14:02" (names
  resolved now; "Former member" for a deleted account); a row opens to the file names (who changed which files
  together). Merges read "Dion and Raka's changes combined".
- **Restore the whole folder to this point:** the row's one action, "Restore the folder to this point" / "이 시점으로
  폴더 되돌리기", confirmed in the dialog's usual way.
  - It takes the repo's lock and first closes every open `sync_pending` row of that folder (each kept as a conflict
    copy, ref deleted), then validates the point's tree (`validTree`, `purge_due` paths left out), journals, and
    writes that point's files through `TeamFiles` as the person (each replaced file keeps its version, removed files
    go to the team trash), as one new commit "Dion restored the folder to today 14:02".
  - **The restore is authoritative for deletes:** a computer that still holds an unsent version of a file the restore
    removed does not bring it back; at its next send that version is kept as a conflict copy
    ("scene3 (Conflict copy - Dion 2026-12-02 14.05).js"), not resurrected.
  - **A restore is received code** for every computer (decision 12), also for the person who pressed it: it brings
    back other people's bytes.
  - **On computers:** files the restore removed go to the computer's trash (see "Receiving on the computer"); a large
    received delete shows one line: "The team restored Promo to today 14:02; 12 files moved to the Trash." / "팀이
    Promo를 오늘 14:02로 되돌렸어요. 파일 12개를 휴지통으로 옮겼어요."
  - Nothing is lost: the restore is itself a point that can be restored back. Media are not in the repo: the dialog
    says "Videos and pictures stay as they are."
- Who: people who can edit the folder. Readers see the list only.

## Received code and Always allow (decision 12)

- The sync is the app's own action, never a `terminal_run`: not on the bar, no rule, no Always. The AI cannot start
  or redirect it: the address is the team window's origin plus the chat id, the request uses the team page's session,
  nothing is read from the folder, no `.git` is written there. #918's git rules are unchanged.
- **The flag is about bytes, not authors.** Review 2 showed that an author check is bypassed: a teammate's code
  arrives under your own name when your AI combines a conflict in your turn, when you restore a point, on "Use the
  team's files" and on the first link. So: **any received byte change to a non-media file that this computer did not
  send itself sets the folder's "received code" flag**, whoever the commit author is. The app compares each received
  file's hash with the hashes this computer sent; only an exact match of its own send is exempt.
- **The flag is on disk** (in the app's per-folder sync state, written before the received files), so an app restart
  or a crash does not drop it. It clears only after a run the person answered by a click, and **never while held
  files exist** (see "Hold received code" above). When held files are written to the folder, the flag is set again at
  that moment, so a run answered while code was held does not let the held code run later with no ask.
- **Effect:** while the flag is set, the next run a rule would allow is asked once, with no Always on that question:
  "Raka changed package.json and scene2.js since your last run." / "지난 실행 뒤로 Raka님이 package.json, scene2.js를
  바꿨어요." (Names from the commits; "the team" when the change came from a restore or a combine.) The same line is
  also shown on every other Run question while the flag is set, not only on rule-allowed runs.
- **Media keep the rule** only when the media check passes on magic bytes (see "Server"): SVG, HTML, XML and unknown
  content are code. Example the check stops: a received `logo.svg` with `<image href="text:/Users/x/.ssh/id_rsa">`
  under a `magick *` rule would read a local file into the image, and the next send would upload it.
- **HyperFrames renders are code under this rule.** The render's headless Chrome keeps its sandbox on and reads no
  `file://` outside the project folder; a test checks the flags.

## What people see

- **Pane:** "Last synced 2 min ago" / "2분 전에 맞춤"; from a local scan: "3 changes on this computer not sent yet" /
  "이 컴퓨터의 변경 3개를 아직 안 올렸어요."; held changes: "3 team changes wait until the preview stops".
- **The run's step, seen by everyone in the chat:** "Got 3 changes from the team · sent 5" / "팀 변경 3개 받음 ·
  5개 올림"; "Dion and Raka both changed index.html. Trina combined them." / "Dion님과 Raka님이 index.html을 둘 다
  바꿨어요. 트리나가 합쳤어요."
- **Offline:** "Not synced: the team server can't be reached. Changes are sent at the next run." The run still goes.
- Never shown: git, commit, merge, push, pull. Five languages.

## Windows and fish

The sync is app code, not a shell line, so the shell does not matter. Bytes as they are (no line-ending change). The
repo keeps the executable bit a macOS or Linux send had; team files do not, so a received script gets it back from the
repo's mode on macOS and Linux, and Windows ignores it.

## Sleep and wake

Sync requests are signed-in requests and count as use while they last; none is made on its own. The turn-start sync
happens while the server is awake for the turn. A send that meets a waking server retries with backoff for up to 60 s.
Each send is applied under one lock: a dropped connection leaves the old or the new state; chunked uploads resume.

## PR split

| PR | Branch | What | Version impact |
|---|---|---|---|
| 0a | `feat/git-in-core` | `git` from `devenv` to `core` in `scripts/system/packages.json`; Mac detection in `install-macos.sh` (with best-effort `softwareupdate`) and `office/office-install.sh` (detect and one line only), reusing `install-srt-mac.sh:105-106`; `tests/unit/system-packages.test.ts`. With the release owner | patch: an install dependency, no behaviour change; makes its release a root update |
| 0b | `refactor/shared-manifest` | `shared/src/manifest/`: the walk and the skip and exclusion rules only, moved from `server/src/devenv/snapshot.ts`; `openFilePath`, `readInside`, the placeholders and `SnapshotStore` stay on the server; the dev environment switched to it | none: no behaviour change |
| 1a | `feat/folder-sync-server` | migration 704; `server/src/sync/` git runner (env, appended config, version check, limits), `validTree`, commits, refs, journal, link, send and receive routes, caps, magic-byte media, rate limits, audit; `TeamFiles.writeIfUnchanged`; `sync_roots` keyed by project and folder id (`service.ts`); storage category; decision file | minor: new API and a server capability |
| 1b | `feat/folder-sync-merge` | merge worker, invented-name and file/folder conflicts to keep-both, `chat:sync/` place in `shared/src/places.ts`, `sync_pending`, 24 h fallback, conflict copies by `conflictCopyName` | minor |
| 1c | `feat/folder-sync-purge` | purge triggers, `purge_due` hidden at once, rewrite by `(path, hash)` with `commit-tree` and `sync_idmap`, swap and recovery, base-unknown fallback; backup by `git bundle` under the lock; nightly repack | minor |
| 2 | `feat/folder-sync-desktop` | project chats (shared and "Only me"): the sync moments, link checks, the asks, desktop safe read, **received-code flag (C1), hold while running (C2), safe writes (H3)**, never overwrite local edits, status line, media list, OS trash with app-held fallback, i18n, `docs/ASKS.md`, `changes/folder-sync.md`; #919's heavy-jobs prompt line gains "a synced folder already has the project's files; `terminal_files` is for other files" | minor: new desktop behaviour |
| 3 | `feat/folder-history` | web: the folder's Version history, "Restore the folder to this point", "Start the history again"; server restore route (lock, pending closed, journal) | minor: new visible feature |

Order: 0a and 0b first (any order), then 1a, 1b, 1c, then 2; 3 after 1c. **No receive reaches computers before PR 2:**
C1, C2 and H3 ship in the same desktop PR that first turns on receive. If 1c does not fit, owner question (b) decides
the fallback before 2 ships. Each goes into the day's batch, never queued alone (0a with the release owner). Desktop
PRs run the desktop e2e and the Mac and Windows jobs before queueing.

**Later (listed only):**
- **GitHub mode** (was PR 4, owner decision 13): "Connect a GitHub repository" on the link sheet, the repository list
  from the requester's own personal GitHub connection (`GET /user/installations`, `…/repositories`), `owner/repo`
  validation, the quoted clone line, `docs/CONNECTIONS.md`. Before it ships: reading `HEAD` cannot see a pull (`HEAD`
  stays `ref: refs/heads/main`, ids live in `packed-refs`, authors in packs), so any change of the resolved commit id,
  and a clone into an empty folder, must count as received code; and because `decide()` blocks only `*` rules after a
  changing part, a line that pulls and then runs (`git pull && npm run build`) must never get Always, even with exact
  rules. A change of the project's GitHub repository must be confirmed again on each computer.
- **Solo chats and chats shared by name** (was PR 5, owner decision 11): the `shared/<title>` folder and the move on
  sharing. Before it ships: managed rules for chat people and groups break invariant 7
  (`server/src/policy/invariants.ts:34`, `convert-additive.ts:119`), so either change the invariant and the conversion
  or keep "managed by chat" in its own column, not in `origin`; the move must re-root the repo (a private chat's old
  history must not become visible to new people); the title is one checked path segment.
- "Export a Trina project to GitHub"; an AI tool to restore a folder to a point; room side chats; "Undo this run" as
  its own action.

## Decisions

- New: `docs/decisions/20261202-folder-sync.md` (PR 1a): the repo per synced folder, one sync = one commit, system git
  from the one list, the computer runs no git, merge and conflict rules, media by magic bytes, exclusion table (with
  `dist`/`build`), `validTree`, purge by `(path, hash)` with an id map, sync roots by id, the received-code flag (Rule A
  narrowed for any received code), hold while running, safe writes, the Later items.
- Changes: `docs/decisions/20261201-terminal-shared-heavy-jobs.md` (#919, on its branch until it merges): folder sync
  moves from "Left out" to this decision for linked project folders; Rule A narrowed by decision 12.

## Risks

- **Migration 704** (re-check). **Root update** for `git` in `core`; a Mac without the Command Line Tools has sync off
  (with a line, nothing else breaks).
- **Permissions:** checked on every call; limited subfolders left out and purged from the repo.
- **Security:** received-code flag by bytes and on disk, magic-byte media, hold while running, safe writes with no
  link on the way, exclusion table, path checks, no links in trees, git locked down with no network.
- **Editor trust (not closed):** an editor open on the synced folder may run a received config file
  (`eslint.config.js`, a Prettier or Vite config) on its own. The help line says so. A person who works in an editor
  must treat a received change like a `git pull`.
- **Clobbering:** server writes only when the hash still matches; the computer never overwrites a file that differs
  from its manifest; else keep both.
- **Load (1 vCPU):** merges in a worker with time and size caps, rename detection off over 1,000 paths; rate limits,
  `terminal_read` not a send; zip caps; render frames sent as media; 1 GB per repo with a way out; mapped pack window
  limits; nightly repack.
- **History on purge:** the rewrite keeps every restore point and drops only the purged content; the fallback
  (owner question (b)) drops points and says so. Backups keep purged bytes until their retention ends.
- **Git itself:** an empty environment, `gitEnv()` with the extra pairs in one `GIT_CONFIG_COUNT`, version check for
  `attr.tree`, `--git-dir` always, `-z` and `--`, memory and time limits; backup by bundle under the lock; a rewrite
  is crash-safe (`.new`/`.old` swap with roll-forward); every write is journaled.

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`,
  `tests/unit/system-packages.test.ts`.
- PR 0a: office Mac installer detects the tools and prints the line when missing, never calls `softwareupdate` or
  sudo; the `/usr/bin/git` stub is never called, exit 69 counts as no git.
- PR 0b: the dev environment's snapshots are the same before and after the move; `shared/src/manifest/` imports
  nothing from `server/`.
- PR 1a, `tests/unit/b-sync-*.test.ts`: link refusals (no read, guest, `..`, absolute); limited subfolder left out and
  re-checked; a linked folder moved and restored from trash still syncs (keyed by id); one send = one commit authored
  as the sender with the plain message; team-folder changes committed at sync start; versions written through `save`
  and `writeIfUnchanged` with `tool: 'sync'`; hash changed meanwhile → keep both, named by `conflictCopyName`; zip caps,
  duplicate entries and central/local name mismatch refused; rate limits; exclusion table and `.system` refused on
  send; `Cf`/bidi names and `COM¹` refused; **media by magic bytes: a `.png` holding JS is code, an SVG is code**; over
  20 MB keeps no history copy; git environment (an inherited `GIT_DIR`, `GIT_CONFIG_PARAMETERS`,
  `GIT_ALTERNATE_OBJECT_DIRECTORIES` or `GIT_EXEC_PATH` has no effect; `gitEnv()`'s pairs and the extra pairs both
  apply with one `GIT_CONFIG_COUNT`; no hooks, no network, no system or global config, a planted `.gitattributes`
  filter not run, also on a git below 2.43); `validTree` refuses a link (120000), a submodule (160000), an excluded
  name and a fold collision in a send, a team commit, a merge result and a restore; a team-side symlink is left out;
  `head` cache rebuilt from the ref; journal: a crash after half the writes finishes or rolls back at start-up; git
  missing → sync off line; track.ts and sync share one queue; the storage category; migration 704 up.
- PR 1b: merge clean, text conflict, over size, timeout; rename detection off over 1,000 paths; **merge-tree invented
  names (`d~<id>`), file/folder and rename/rename conflicts become keep-both before `validTree`, a `120000` from either
  side fails**; moves; edit against delete; `chat:sync/` only for that chat's turn, parsed by `parsePlace`, marked as
  data; 24 h fallback line with the `conflictCopyName` name and its pending ref deleted.
- PR 1c: **shared-blob purge: two paths with the same bytes, one purged → the other stays in every commit and its
  blob stays; the purged path's blob is gone (`git cat-file` fails) only when no path uses it**; binary files survive
  the rewrite byte for byte; every other commit keeps author, time and message; **id map: a computer with an old base
  sends and receives with no combine**; **base-unknown fallback sends only files changed against the computer's own
  manifest and trashes untouched local-only files, so a purged file does not come back**; `purge_due` paths are out of
  `changes` and restore at once; runs only when the hash is in the repo; **swap recovery for each state: `.new` without
  marker, `.new` with marker and no repo (roll forward), `.old` next to a good repo, `.old` alone**; **backup under the
  lock: a repack and a prune during the backup still give a bundle that clones and passes `fsck`**; repack keeps
  `main`.
- PR 2, `tests/unit/e-folder-sync.test.ts`, `desktop/e2e/folder-sync.spec.ts`: no sync on the home fallback or refused
  folders; first-send and large-delete asks; exclusion table both ways with `foldKey`, trailing dots, `GIT~1`, `:`;
  links skipped; desktop safe read refuses a swapped file (device/inode, Windows file id); bad received paths refused;
  fold collisions refused, also a case-only rename (`Logo.png` → `logo.png`); sync before the Run question and
  "combine first" with nothing typed; send at prompt return, not on `terminal_read`; unstable files wait; turn-start
  sync; **received-code flag: set by a teammate's change, by your own AI's combine (author = you), by a restore, by
  first link and by "Use the team's files"; not set by an exact echo of your own send; kept after an app restart;
  cleared only by an answered run; ask once with no Always; the line shown on every Run question**; media-only (magic
  bytes) keeps the rule; **a received `logo.svg` with `<image href="text:…">` sets the flag under a `magick *` rule**;
  **hold while running: with a preview or watcher running in the folder, received code is held and the pane says so,
  then written when it stops; media written at once; preview running, code held, the person answers a run, the
  preview stops, the held files are written, and the flag is set again**; **safe writes: a parent that is a symlink (`assets` → `~/.ssh`)
  or a junction, or that becomes one between check and rename, gets no write and no trash move**; a local edit not
  sent is never overwritten (conflict copy written next to it), also for a read-only person; OS trash fallback to the
  app-held folder; media listed, not downloaded; offline text; two people on two computers, a conflict combined by the
  AI; Codex and API engines get the same result text.
- PR 3: the folder list and file names per point, names resolved now ("Former member"); restore takes the lock, closes
  pending rows as conflict copies, leaves `purge_due` paths out, writes versions and trash, is undoable; an unsent
  computer version of a removed file comes back as a copy, not the file; a restore sets the received-code flag on
  every computer; readers see only the list; "Start the history again" says what it loses; the media line.
- Real use before "done": two computers, one HyperFrames project, a render on each, on qa.trina.app; a restore to an
  earlier point there.

## Review history

- **Review 1 (product and security, 2026-12-02):** sync before the Run question, at turn start and at prompt return;
  stable-file check; home fallback and system folders refused; first-send and large-delete asks; one folded exclusion
  table both ways; link and path checks both sides; merge caps in a worker; zip caps; rate limits; limited subfolders
  left out; hash re-check before write; moves by hash; edit beats delete; renders not auto-downloaded; latest copy only
  over 20 MB; guests refused at link; `*.key` kept for Keynote. The owner then kept the hidden git.
- **Re-review of the git revision:** git with an empty environment, `--git-dir`, `-z`, `--`, memory limits;
  `validTree` for every tree; `refs/pending/<id>` with the ref as source of truth; sync mode per project; purge by
  rewriting history instead of re-rooting on every trash expiry; restore under the lock and authoritative for deletes;
  author ids with names resolved at read; PR 0a and 0b.

## Review 2 (2026-12-02, pras)

Two reports: claims against code, and a security and feasibility review with probes on git 2.49.

**Facts fixed (claims against code):**
- `openFilePath` is Bun-only and `snapshot.ts` imports server-only code: PR 0b moves only the walk and the rules; the
  desktop gets its own safe read (`O_NOFOLLOW` plus device/inode, Windows file id).
- The office Mac is `scripts/office/office-install.sh` (per user, no sudo), not `install-macos.sh`; no
  `softwareupdate` as root there; detection reused from `install-srt-mac.sh:105-106`.
- Invariant 7 allows `origin` only on person rules: managed chat rules for people and groups would break it. Moved with
  shared-by-name to Later, with the fix stated.
- Conflict place: `chat:sync/…` in `shared/src/places.ts` (`RESERVED`, `parsePlace`), not `virtual.ts`.
- `TeamFiles`: exact methods named (`save` with `baseSha`, new `writeIfUnchanged`), `tool: 'sync'`; conflict copies by
  `conflictCopyName`.
- `sync_roots` keyed by project and folder id, since folder moves and trash restores rewrite `folder_path`.
- Added: storage category, all purge triggers, backup walk, `.system` already hidden from the sandbox, `dist`/`build`
  decision, off-site backup retention, `isPersonalFolder` at `:27`, 51 MiB body cap, ctime/inode rehash, Docker groups,
  `GIT_CONFIG_COUNT` merge, #918/#919 still open, the heavy-jobs decision's "Left out".

**Design changed (security and feasibility):**
- **C1:** the decision 12 flag is set by any received byte change this computer did not send, whoever the author is;
  kept on disk; set on first link, "Use the team's files" and restore; media by magic bytes (SVG, HTML, XML, unknown
  = code); the line on every Run question. Why: the author check let a teammate's code run under your own name.
- **C2:** received code is held while a process runs in the folder; editor trust is a stated risk. Why: watchers and
  hot reload run received code with no click.
- **H1:** GitHub mode moved to Later with the two fixes it needs first.
- **H2:** purge by `(path, hash)`, blob dropped only when unused, rebuilt with `commit-tree`, `sync_idmap` for bases,
  safe base-unknown fallback, `purge_due` hidden at once. Why: the old rewrite removed live files with the same bytes,
  broke binary data and forced a nightly combine that brought purged files back.
- **H3:** safe writes with `lstat` of every parent, temp file, recheck, rename. Why: a symlinked or junction parent let
  writes and trash moves leave the folder.
- **Medium:** merge-tree invented names and file/folder conflicts become keep-both; backup by `git bundle` under the
  lock; swap roll-forward; never overwrite local edits on receive; 1-vCPU limits (rename detection off over 1,000
  paths, render frames as media, no send on `terminal_read`, a way out at the 1 GB cap, cgroup and pack window instead
  of `prlimit --as`).
- **Low:** `attr.tree` version check; `Cf`/bidi names refused; app-held trash fallback; zip duplicate and name
  mismatch refused; `COM¹` after NFKC.
- **MVP cut:** PR 4 (GitHub mode) and PR 5 (shared by name, solo chats) moved to Later; PR 1 split into 1a, 1b, 1c;
  C1, C2 and H3 in PR 2, before any receive reaches computers.

## Open questions for the owner

Decisions 2, 5, 11, 12 and 13 were decided on 2026-12-02. Review 2 asks:

a. **Cut GitHub mode and shared-by-name (with solo chats) from v1?** Recommended: yes. Both need extra design (GitHub:
   pull detection by commit id and no Always for "pull then run"; shared by name: invariant 7 and a re-root on the
   move). v1 keeps project chats only.
b. **Rewrite or re-root, and if the history rewrite with an id map is too big for v1:** the rewrite replaces the
   owner's "re-root" wording and needs the owner's yes (it keeps restore points that a re-root on every trash expiry
   would wipe). If it is too big for v1: batch trash-expiry purges into one weekly re-root, or re-root at each
   purge? Both lose restore points older than the re-root; weekly loses them less often. Recommended:
   the full rewrite; weekly batching only as the fallback.
c. **`dist` and `build`: in or out of the sync?** Recommended: out (each computer builds them); a project that keeps
   its output there would need it in.
d. **Hosted off-site backup retention:** what number does the purge notice show? The off-site copy is the real backup
   on hosted servers and its retention is not in this repo.

## Result

Filled in at the end.
