# Desktop terminal: a chat's folder kept in step with the team server

- Date (UTC): 2026-12-02 07:56, revised 2026-12-02 after a product and a security review (see "Review changes")
- Branch: `plan/terminal-project-git` (this plan). Code: `feat/folder-sync-server` (PR 1), `feat/folder-sync-desktop`
  (PR 2), `feat/folder-sync-solo` (PR 3). All start after #918 and #919 are on `dev` (same files:
  `desktop/src/main/terminal.ts`, `desktop/src/common/terminal-rules.ts`, `server/src/chat/terminal-tools.ts`,
  `server/src/chat/terminal-files.ts`).
- Status: draft (owner questions open, see the end)
- Where: server (files, chat) and desktop (E). Why: the owner's decisions of 2026-12-02 on several people working on
  one code-made video project (HyperFrames) from their own computers through shared chats (see
  docs/REPOSITORY-RULES.md). Code owner: pras. Product owner: Dion.
- Version impact: minor for each PR. New behaviour and new API routes. An old app never calls the routes; a new app
  sees 404 on an old server and keeps today's plain folder.

## Goal

Marketing videos are now code: HTML/JS projects plus media. Several people work on one project from their own
computers in a shared chat. Today the only bridge is `terminal_files` (#919, `server/src/chat/terminal-files.ts`): it
copies single files and never overwrites ("name (2)"), so versions tangle. Plan (i) "Heavy jobs" of
[20261201-1543-terminal-always-shared](20261201-1543-terminal-always-shared.md) checked that there is no folder sync.

After this work the folder a project is linked to on a person's computer is kept in step with the project's team
folder around every AI terminal run. When two people changed the same file, the AI combines the changes. People never
see or type git. History is the Files screen's existing "restore earlier version".

## Owner decisions (fixed)

1. Non-developers never see or type git.
2. The history lives on the team's own server, next to the team files. No GitHub or other outside service. Same folder
   permissions as team files (read = receive, edit = send). The same on self-hosted servers. In the team backup.
   (The decision said "a hidden git repo"; this revision proposes the file versions instead: owner question 1.)
3. Commands run only on the sender's own computer. Shared chats never run on the chat owner's computer.
4. The app updates the folder before an AI terminal job and sends changes after it. The AI merges conflicts; only
   cases it cannot resolve ask people.
5. Large media stay out of the merge, as plain team files.
6. History is shown as "restore earlier version", never as git.
7. Shared chats first; solo chats use the same mechanism quietly.
8. No new server port: the existing https connection and sign-in of the desktop app.
9. Lands after #918 and #919.
10. The synced folder is one everyone in the chat can open (project folder, a `shared/` or group folder), never the
    chat owner's personal folder for a shared chat. Solo chats use the personal folder.

## What is there today (origin/dev `e7f0d53ede`)

- **Projects and folders.** `projects.folder_path` (`server/migrations/001_init.sql:49`). Who sees a project's chats
  = who can read its folder (`canSeeProject`, `server/src/chat/projects.ts:50`; `server/src/chat/shared.ts` header).
  A personal project (`users/<id>/…`) never shares its chats (`isPersonalFolder`, `projects.ts:25`).
- **Chats shared by name** have no project and no folder (`chats.people_shared_at` + `chat_audience`,
  `server/src/chat/store.ts:30`, `server/src/chat/people-share.ts`).
- **Personal folders cannot carry rules** (`server/src/admin/access-rows.ts:47`). A deleted account's personal folder
  goes to the owner's archive or is deleted (docs/DECISIONS.md, "Deleting is as heavy as before"); their shared chats
  go after the chat trash days (`server/src/chat/chat-lost.ts`).
- **Permissions:** `authorize()` (`server/src/policy/authorize.ts`) with `RuleSet` (`server/src/policy/access.ts`):
  additive rules plus "Limit access" folders (`limitedAt`); rule rows carry an `origin`. Guests read one project
  (`guestProjects`) with smaller write caps (`server/src/config.ts`).
- **Versions:** each overwrite keeps the old bytes in `.system/history` with a `file_versions` row holding `sha256`
  and `version` (`saveVersion`, `server/src/files/store.ts:230`). The Files screen and the AI's `read versions`
  ([20261117-ai-file-versions](../../decisions/20261117-ai-file-versions.md)) show them. Conflict copies exist
  (`conflictCopyName`, `recordConflictCopy`).
- **Hash manifests already exist** for the server's dev environment: `server/src/devenv/snapshot.ts` (path → size,
  times, sha256; `SKIP_NAMES`; `SNAPSHOT_MAX_FILES` 20,000; hash only when size or times changed; `openFilePath`) and
  `server/src/devenv/track.ts` (changes of a box command become file events and versions; an outside edit during a
  command becomes a conflict copy; one command per project at a time).
- **Backup** includes `.system` (history, trash) (`server/src/system/backup.ts` header).
- **Desktop to server:** the team page's session (`app.webContents.session.fetch`, `desktop/src/main/app-window.ts`
  `chatProject`); POSTs need the CSRF header (`server/src/http/middleware.ts:285`). Bodies stop at about 51 MB
  (`SMALL_UPLOAD_MAX`, `shared/src/api/common.ts:33`); larger files use 8 MB chunked uploads
  (`server/src/uploads/sessions.ts`).
- **The terminal (#918/#919):** `folder()` falls back to the home folder with `chosen: false`
  (`desktop/src/main/terminal.ts`); the AI's run returns once the output settles (`settle()`), while a render keeps
  running for minutes.
- **Sleep:** the Free plan is back on prod since 2026-12-01 (1 vCPU, sleeps after 20 min idle); hosted trials sleep
  too. A signed-in request counts as use; the control plane wakes a sleeping server (`server/src/system/activity.ts`).
- **Migrations:** highest on dev is `703_g_problem_reports.sql`; open PRs #935 and #681 use other numbers. This work
  takes **704**; re-check before pushing PR 1.

## The design: file versions, no hidden git (recommended)

**Compared (owner question 1):**

| | Hidden git per folder on the server | File versions as the base (chosen) |
|---|---|---|
| Merge base | the commit the computer last had | the `file_versions` row (sha256) the computer last had, per file |
| New code | isomorphic-git, repo store, snapshot commits, backup lock, weekly repack, 1 GB cap | a hash list on the computer, a per-file three-way merge on the server |
| History people see | file versions anyway (decision 6) | file versions (unchanged) |
| Deleting a person's content (purge, account deletion) | must also rewrite repos | already handled by the versions code |
| Base gone (versions pruned) | never | keep both (a conflict copy) |

Git would add a second history next to the one people see, with its own backup, cleanup and purge rules, and every
merge would still be per file. The only things git gives that versions do not are an atomic multi-file unit and
rename detection; a send is already applied as one unit under one lock, and moves are found by hash (below). So the
plan drops the repo. The team folder and its versions are the only history, in the backup as today.

**In short:** the computer keeps `{path → size, mtimeMs, sha256, version}` of what it last synced. A send carries the
changed files with the sha256 they were based on. The server merges per file against that version's bytes from
`.system/history` and writes through the Files code as the sender. The computer runs no git.

**One manifest code, not a third copy:** the pure parts of `server/src/devenv/snapshot.ts` (walk, skip names, caps,
hash cache by size and times, `openFilePath`) move to `shared/src/manifest/` and are used by the dev environment, the
server's sync and the desktop app. The exclusion table (below) lives there too.

## Where the synced folder sits (decision 10)

| Chat | Synced folder | Who can open it |
|---|---|---|
| Team project chat, shared or "Only me" | the project folder, or a subfolder chosen when linking | the project's people (`canSeeProject`): the chat's people by construction |
| Chat in a personal project | that personal project's folder | its owner only (its chats are never shared) |
| Solo chat, no project (PR 3) | `users/<me>/Synced/<chat title>/` | the person |
| Chat shared by name, no project (PR 3) | `shared/<chat title>/`: "Limit access", its rules "managed by the chat" (`origin: 'chat:<id>'`) | exactly the chat's people and groups, edit |
| A room's side chat | not synced (later) | |

- **A solo chat shared later (PR 3): the folder moves** to `shared/<chat title>/` (a free name if taken). One line in
  the share dialog: "Its folder moves to Shared ▸ Promo so everyone in this chat can open it." / "모두가 열 수 있도록
  폴더를 공유 ▸ Promo로 옮겨요." The rules follow the chat's people in the same save as the audience
  (`people-share.ts`); the Files screen shows them as "Managed by the chat Promo" and does not let people edit them
  there. Why move, not grant: a personal folder cannot carry rules (`access-rows.ts:47`) and leaves with its owner. The
  Files move keeps versions.
- **No access, no sync.** Members without read get no link: "You can't open this chat's folder (Projects ▸ Promo), so
  your computer can't get its files. Ask Dion for access." / "이 채팅의 폴더(프로젝트 ▸ Promo)를 열 수 없어서 컴퓨터로
  파일을 받을 수 없어요. Dion님께 권한을 요청하세요." Read-only people receive only: "You can view this folder but not
  change it, so changes here stay on this computer." / "이 폴더는 볼 수만 있어서 여기서 바꾼 내용은 이 컴퓨터에만
  남아요." **Guests are refused at link** in this version (they are browser-first).
- **A "Limit access" folder inside** the synced folder is left out of the sync for everyone (not sent, not received),
  with one line: "Promo/finance has its own access and isn't synced." Checked again on every call.
- **The chat owner leaves the team:** project and `shared/` folders are the team's, so nothing changes. A folder in the
  person's own `users/<id>/` goes where the personal folder goes.

## When the app syncs

Sync happens only around AI runs and turns, never on a timer, so a left-open app never keeps a sleeping team awake.

1. **Turn start.** When a turn starts from a desktop app that has the chat's folder linked, the server asks that app
   (the sender's, through the terminal channel) to sync before the AI starts, so the person's hand edits and the AI's
   file tools on the team folder see the same files. A short wait (10 s), then the turn goes on and says "not synced".
2. **Before a `terminal_run`, before the Run question or the rule match:** send, then receive. If the receive found a
   text conflict, nothing is typed: the tool result says "combine first" and lists the files (below).
3. **When the AI's run returns** (the output settled) and **again when that tab returns to its prompt**, and on
   `terminal_read` and `terminal_stop` of that tab: send. A render that runs for minutes is therefore sent when it ends.
4. **Stable files only:** a file is sent only when its size and mtime are the same in two checks about 2 s apart; a
   file still being written waits for the next sync.

The person's own edits (their own tab or editor) are sent at the next of these moments.

## What can be linked, and what is never synced

- **Never against the home fallback:** the sync runs only for a folder the person chose (`folder().chosen`). Refused
  as a sync folder: the home folder, `/`, a drive root, `~/Library`, `%APPDATA%`/`AppData`, the user-data folder, and
  any folder that holds one of those.
- **First send asks once:** "Send 412 files (85 MB) to Projects ▸ Promo?" / "파일 412개(85 MB)를 프로젝트 ▸ Promo에
  올릴까요?" **Send** / **Not now**. Both sides hold files: **Combine** / **Use the team's files** (the computer's
  files move to "Promo (before linking)").
- **Large deletes ask once:** a send that deletes more than 20 % of the folder's files or more than 50 files asks
  "Delete 63 files from Projects ▸ Promo too?" with **Delete** / **Keep them on the team**. No Always. Entries in
  `docs/ASKS.md` (`desktop.sync.first`, `desktop.sync.deletes`).
- **One exclusion table, both directions** (`shared/src/manifest/exclude.ts`, one test). Each path segment is
  compared after: trailing dots and spaces stripped, ignorable code points removed, `foldKey` (NFKC, lower case,
  `server/src/policy/names.ts`). Excluded at any depth:
  - `.git` and every `.git*` name (`.gitattributes`, `.gitmodules`, case and Unicode variants), `GIT~1`;
  - `SKIP_NAMES` (`node_modules`, `dist`, `build`, `.next`, `.venv`, `__pycache__`, `.cache`, `.turbo`, …) and
    `.env`, `.env.*`, `.env-*`, `.envrc`;
  - tool settings that run programs or hold tokens: `mise.toml`, `.mise.toml`, `.vscode`, `.idea`, `.npmrc`,
    `.yarnrc*`, `bunfig.toml`, `.netrc`;
  - keys: `*.pem`, `id_rsa*`, `id_ed25519*`, `*.p12` (not `*.key`: that is a Keynote file);
  - `.DS_Store`, `Thumbs.db`, `.system` at the folder's top (sends never write `<project>/.system/`);
  - refused outright (the send stops with a line): a name with `:` (Windows streams), an 8.3 short name (`~1`),
    a control character.
- **Reading files on the computer:** skip files with more than one link; open with `O_NOFOLLOW` and compare the
  opened file's device and inode with the walk's `lstat` (`openFilePath` from snapshot.ts); walk only folders whose
  realpath stays under the root; never follow a symlink.
- **Received paths (desktop):** refused when absolute, with a drive letter, `\`, `..`, an empty segment or NUL, or
  when the exclusion table matches. **Name collisions** after `foldKey` are refused on every platform (APFS folds case
  too); Windows-only names (`CON`, `NUL`, `<>:"|?*`, over 260 characters) are not written and are listed in one line.
- **Server checks:** `subfolder` through `parseInput`, no `..` or absolute paths, `authorize(read)` on the project and
  on the subfolder.

## Server

- **Routes** (existing session, CSRF header, no new port):
  - `POST /api/sync/link {chatId, subfolder?}` → `{ folder, canSend, left out: [...] }` or a plain refusal;
  - `GET /api/sync/state?chat=…` → per file `{path, size, sha256, version, media}` (the computer diffs against its own
    list);
  - `GET /api/sync/files` → the bytes of named text files as one zip stream; media through the existing download
    route;
  - `POST /api/sync/send` (zip, at most 45 MB per request, more as several) `{ changes: [{path, sha256, baseSha256,
    action}], media: [{path, uploadId, baseSha256}] }` → `{ applied, conflicts, keptBoth }`.
- **Every call** re-checks read (and write for send), the "Limit access" folders inside, and the chat's visibility.
  Rate limit per person and folder (link 10/min, send 30/min).
- **Zip caps on real bytes:** per entry 5 MB, total 45 MB, at most 5,000 entries per request; a larger expanded size
  than declared is refused.
- **Applying a send** (one lock per synced folder, shared with track.ts's per-project queue so a server dev
  environment command and a sync never interleave):
  1. Each change: if the team file's sha256 is still `baseSha256`, write it through `TeamFiles` as the sender, actor
     `{ userId, turnId, via: 'sync' }` (the old content becomes a version). Deletes go to the trash.
  2. Otherwise, a text file: three-way merge (node-diff3, MIT, pinned) with the base bytes found by sha256 in that
     file's `file_versions`. Only for files under 512 KB and 20,000 lines, in a worker with a 5 s limit. Clean: write
     the merged file. Conflicting: a text conflict (below).
  3. Otherwise (binary, too large, base pruned, merge timed out): keep both: "logo (Raka's computer).png"
     (`conflictCopyName`).
  4. **Moves:** a delete and a create with the same sha256 in one send are one Files move (versions and shares follow).
  5. **Edit against delete:** the edit wins on either side; the file stays.
  6. Before writing, the server checks the file's hash again against what it read at step 1; if it changed meanwhile,
     keep both.
- **Text conflicts and the AI:** the computer's version with conflict markers is kept for that chat's turn as
  `sync:conflicts/<path>` (a virtual place, `server/src/files/virtual.ts`), its text marked as data, not instructions.
  The tool result tells the AI which files to combine; the AI writes the combined file into the team folder with its
  usual edit tool; the next receive brings it to the computer. A `sync_pending` row (migration
  `704_c_folder_sync.sql`: `id, folder_path, user_id, chat_id, turn_id, conflicts_json, created_at, done_at`) remembers
  it. Left unfinished for 24 h: the team version stays, the computer's is kept as a conflict copy, and the chat gets
  one step line: "Raka's changes to index.html are kept as index (Raka's computer).html." Only when the AI cannot
  tell which change is wanted does it ask, in its answer.
- **Media and size:** pictures, video and audio over 1 MB and any file over 5 MB are not merged; they go as plain
  team files through the chunked uploads. **Renders are sent but never downloaded by other computers automatically:**
  received media are listed in the pane ("2 new videos on the team") and fetched with one press, or when a run's
  command names them. Files over 20 MB sent by sync keep only their latest version (no history copy), so renders do
  not fill the disk. Caps: 20,000 files (`SNAPSHOT_MAX_FILES`); storage counts toward the plan (`assertStorageRoom`).
- **The server's dev environment** (track.ts): a sync apply goes through the same per-project queue; a box command's
  window records sync writes as outside edits, so the existing conflict-copy rule applies.
- **Audit:** `sync.send`, `sync.receive` (counts, sizes, chat, turn; no file names, no content).

## Code pulled from others and Always allow (security C1, owner question 2)

- The sync is the app's own action, never a `terminal_run`: not on the bar, no rule, no Always. The AI cannot start
  or redirect it: the address is the team window's origin plus the chat id, the request uses the team page's session,
  and nothing is read from the folder. No `.git` is written; #918's git rules are unchanged.
- **New rule (recommended, waiting for the owner):** the receive in step 2 above runs *before* rule matching. If it
  brought another person's change to any non-media file since this person's last run in that folder, the next run that
  a rule would allow is asked once, with no Always on that question: "Raka changed package.json and scene2.js since
  your last run." / "지난 실행 뒤로 Raka님이 package.json, scene2.js를 바꿨어요." Media-only changes keep the rule.
  This narrows Rule A for code that came from someone else: an `npm run *` rule would otherwise run a teammate's new
  script with no click.
- **HyperFrames renders are code under this rule** (they run the project's HTML/JS in a browser). The render's
  headless Chrome keeps its sandbox on and reads no `file://` outside the project folder; a test checks the flags.

## What people see

No new buttons: the pane's folder button and one status line.

- **Pane:** "Last synced 2 min ago" / "2분 전에 맞춤". From a local scan: "3 changes on this computer not sent yet" /
  "이 컴퓨터의 변경 3개를 아직 안 올렸어요." Receive only, left-out folders and errors in one plain line.
- **The run's step, seen by everyone in the chat:** "Got 3 changes from the team · sent 5" / "팀 변경 3개 받음 ·
  5개 올림"; "Dion and Raka both changed index.html. Trina combined them." / "Dion님과 Raka님이 index.html을 둘 다
  바꿨어요. 트리나가 합쳤어요."
- **History:** each file's version history on the Files screen, "Dion (from computer)" / "Dion (컴퓨터에서)".
- **Offline:** "Not synced: the team server can't be reached. Changes are sent at the next run." The run still goes.
- Never shown: git, commit, merge, push, pull. Five languages (`desktop/src/common/i18n.ts`, the server's i18n
  table).

## Windows and fish

The sync is app code, not a shell line, so the shell does not matter. Bytes as they are (no line-ending change). The
executable bit is not kept by team files; a sent script keeps its bit on the sender's computer only, and received
files get the folder's default mode (a known limit, one line in the help).

## Sleep and wake

Sync requests are signed-in requests and count as use while they last; no request is made on its own. The turn-start
sync happens while the server is awake for the turn. A send that hits a waking server retries with backoff for up to
60 s. Each send is applied under one lock, so a dropped connection leaves the old or the new state; chunked media
uploads resume.

## Scope

- **PR 1, server (minor):** migration 704, `server/src/sync/` (routes, apply, merge worker, conflicts place, managed
  rules origin), `shared/src/manifest/` (moved from `devenv/snapshot.ts`, the dev environment switched to it, no
  behaviour change), node-diff3 in NOTICE. Decision file `docs/decisions/20261202-folder-sync.md`.
- **PR 2, desktop (minor), project chats (shared and "Only me"):** `desktop/src/main/folder-sync.ts`, the four sync
  moments, the C1 ask (if the owner says yes), the link checks, the two asks, the status line, media list, i18n,
  `docs/ASKS.md`, `changes/folder-sync.md`. The heavy-jobs prompt line of #919 gains "a synced folder already has the
  project's files; `terminal_files` is for other files".
- **PR 3 (minor):** solo chats without a project, chats shared by name, the move to `shared/<title>` with managed
  rules.
- **Out:** "Undo this run" (a later PR of its own if wanted: the versions with the run's turn id already allow it);
  room side chats; phone and web; a timer sync; guests.

## Steps

1. After #918/#919 merge: `feat/folder-sync-server` from fresh dev; check the migration number; PR 1.
2. `feat/folder-sync-desktop`; PR 2; desktop e2e and the Mac/Windows jobs before queueing.
3. `feat/folder-sync-solo`; PR 3.
4. Each PR goes into the day's batch, never queued alone.

## Decisions

- New: `docs/decisions/20261202-folder-sync.md` (PR 1): versions as the merge base (no repo), the four sync moments,
  the exclusion table, the folder per chat kind, the move on sharing, and C1 if the owner agrees.
- Changes: [20261201-terminal-shared-heavy-jobs](../../decisions/20261201-terminal-shared-heavy-jobs.md) (#919):
  "there is no folder sync" no longer holds for linked folders; Rule A narrowed by C1 if agreed.

## Risks

- **Migration 704** (re-check). **Permissions:** checked on every call; limited subfolders left out; managed rules
  follow the chat in one transaction (PR 3). **Security:** exclusion table, path checks, no symlinks or hard links, C1.
  **Clobbering:** writes only when the hash still matches; else keep both; the computer writes only files unchanged
  since its last sync. **Load:** merges capped and in a worker; rate limits; zip caps. **Purge and account deletion:**
  no second history exists, so the versions code already covers it (with the git design this would have needed repo
  rewrites).

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`.
- PR 1, `tests/unit/b-sync-*.test.ts`: link refusals (no read, guest, read-only send, `..` and absolute subfolders);
  limited subfolder left out and re-checked per call; send writes with versions and `via: 'sync'`; hash changed
  meanwhile → keep both; three-way merge clean and conflicting; merge size and time caps; base pruned → keep both;
  move by sha256; edit against delete keeps the edit; zip caps on real bytes; rate limits; `.system` and the exclusion
  table refused on send; files over 20 MB keep no history copy; `sync:conflicts/` only for that chat's turn and marked
  as data; 24 h fallback and its step line; track.ts and sync share one queue; the dev environment's snapshot tests
  still pass on the moved code; migration 704 up.
- PR 2, `tests/unit/e-folder-sync.test.ts`, `desktop/e2e/folder-sync.spec.ts`: no sync on the home fallback or refused
  folders; first-send and large-delete asks; the exclusion table both ways with `foldKey`, trailing dots, `GIT~1`,
  `:`; hard links and symlinks skipped; received bad paths refused; fold collisions refused (also a case-only rename
  `Logo.png` → `logo.png`); sync before the Run question and "combine first" with nothing typed; send when the tab
  returns to its prompt; unstable files wait; turn-start sync; C1 ask once with no Always and media-only keeping the
  rule; media listed, not downloaded; offline text; two people on two computers in one shared chat, a conflict combined
  by the AI; Codex and API engines get the same result text.
- PR 3: solo folder; share by name moves it with versions; managed rules follow the audience and are read-only on the
  Files screen; creator deleted: the folder stays.
- Real use before "done": two computers, one HyperFrames project, a render on each, on qa.trina.app.

## Review changes (2026-12-02)

All must-fix, critical, high and medium items are in. Changed from the first draft: the hidden git is dropped
(versions as base); sync moved before the Run question and added at turn start and at prompt return; home fallback and
system folders refused; first-send and large-delete asks; one folded exclusion table; hard-link and symlink checks;
path checks both sides; per-file merge caps in a worker; zip caps; rate limits; limited subfolders left out instead
of sync off; hash re-check before write; moves by hash; edit beats delete; renders not auto-downloaded and only the
latest copy of files over 20 MB; "Last synced" wording; guests refused at link; managed rules for `shared/<title>`;
"Undo this run" out; the 24 h fallback leaves a step line; `*.key` dropped (Keynote). Not taken: none.

## Open questions for the owner (one recommendation each)

1. **Hidden git, or the file versions as the history?** Recommended: file versions, no repo. The history people see is
   the versions anyway (decision 6); a repo would be a second history with its own backup, cleanup and purge rules,
   for no merge that versions cannot do.
2. **Code pulled from teammates and Always allow (security C1).** Recommended: after a sync brought someone else's
   change to a non-media file, the next rule-matched run asks once, with no Always on that question; media-only
   changes keep the rule. This narrows Rule A for code from others.
3. **A chat shared by name: where its folder goes.** Recommended: `shared/<chat title>/`, limited to the chat's
   people, rules managed by the chat.
4. **Media line:** recommended pictures, video and audio over 1 MB and any file over 5 MB are not merged; files over
   20 MB keep only their latest version.

## Result

Filled in at the end.
