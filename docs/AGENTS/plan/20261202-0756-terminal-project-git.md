# Desktop terminal: a chat's folder kept in step with the team server, history in a hidden git there

- Date (UTC): 2026-12-02 07:56; revised the same day after a product and a security review, then with the owner's
  final decisions (see "Review changes" and "Owner decisions")
- Branch: `plan/terminal-project-git` (this plan). Code: see "PR split". Everything starts after #918 and #919 are on
  `dev` (same files: `desktop/src/main/terminal.ts`, `desktop/src/common/terminal-rules.ts`,
  `server/src/chat/terminal-tools.ts`, `server/src/chat/terminal-files.ts`).
- Status: draft, decided (no open questions)
- Where: server (files, chat, system), web (Files), desktop (E). Why: the owner's decisions of 2026-12-02 on several
  people working on one code-made video project (HyperFrames) from their own computers through shared chats (see
  docs/REPOSITORY-RULES.md). Code owner: pras. Product owner: Dion.
- Version impact: minor for each PR (per PR below). The `packages.json` change makes the release that carries PR 1 a
  root update (docs/RELEASE-CI.md). Old apps never call the new routes; a new app sees 404 on an old server and keeps
  today's plain folder.

## Goal

Marketing videos are now code: HTML/JS projects plus media. Several people work on one project from their own
computers in a shared chat. Today the only bridge is `terminal_files` (#919, `server/src/chat/terminal-files.ts`): it
copies single files and never overwrites ("name (2)"), so versions tangle. Plan (i) "Heavy jobs" of
[20261201-1543-terminal-always-shared](20261201-1543-terminal-always-shared.md) checked that there is no folder sync.

After this work the folder a project is linked to on a person's computer is kept in step with the project's team
folder around every AI terminal run. Two people's changes to one file are combined by the AI. The team can see who
changed which files together and put the whole project back to an earlier point. People never see or type git.
Developer projects can use GitHub instead.

## Owner decisions (final)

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
    managed by the chat.
12. **Code pulled from others:** if a sync brought another person's change to a non-media file, the next run a rule
    would allow asks once, with no Always on that question; media-only changes keep the rule. This **narrows Rule A**
    for code that came from someone else (Rule A, #918 (g)).
13. **Developer projects:** when linking a folder the person can choose "Connect a GitHub repository" instead. GitHub is
    then the sync, Trina's sync never touches that folder, and the AI uses real git in the terminal under #918's exact
    rules for pull, push and checkout. "Export a Trina project to GitHub" is later (listed only).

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
  additive rules plus "Limit access" folders (`limitedAt`); rule rows carry an `origin`. Guests read one project.
- **Versions:** each overwrite keeps the old bytes in `.system/history` and a `file_versions` row (`saveVersion`,
  `server/src/files/store.ts:230`); the Files screen shows "Version history" per file (`web/src/pages/Files.tsx`,
  `files.history`). Conflict copies: `conflictCopyName`.
- **Hash manifests** for the server's dev environment: `server/src/devenv/snapshot.ts` (`SKIP_NAMES`,
  `SNAPSHOT_MAX_FILES` 20,000, hash only when size or times changed, `openFilePath`) and `server/src/devenv/track.ts`
  (one box command per project at a time; an outside edit during a command becomes a conflict copy).
- **Backup** archives `.system` incrementally by size and mtime (`server/src/system/backup.ts` header).
- **System git today** (`scripts/system/packages.json`, group `devenv`, install `default`): install-linux.sh default,
  the hosted image and Windows WSL (`scripts/windows/install-wsl-server.ps1` runs `install-linux.sh install`) have it;
  `install-linux.sh --minimal` and the **Docker image** (`docker/Dockerfile`: groups `minimal docker` plus optional
  fonts/browser/video) do **not**; the **office Mac** (`scripts/install-macos.sh`) has only Apple's `/usr/bin/git`
  stub, which needs the Command Line Tools.
- **GitHub:** a GitHub connector signs in through the server's GitHub App (`server/src/integrations/github/app.ts`,
  [20261120-github-connector](../../decisions/20261120-github-connector.md)); its user token stays on the server and
  serves GitHub's MCP tools in chats.
- **Desktop to server:** the team page's session (`app.webContents.session.fetch`, `desktop/src/main/app-window.ts`
  `chatProject`); POSTs need the CSRF header (`server/src/http/middleware.ts:285`). Bodies stop at about 51 MB
  (`SMALL_UPLOAD_MAX`, `shared/src/api/common.ts:33`); larger files use 8 MB chunked uploads.
- **The terminal (#918/#919):** `folder()` falls back to the home folder with `chosen: false`; the AI's run returns
  once the output settles (`settle()`), while a render keeps running for minutes.
- **Sleep:** the Free plan is back on prod since 2026-12-01 (1 vCPU, sleeps after 20 min idle). A signed-in request
  counts as use; the control plane wakes a sleeping server (`server/src/system/activity.ts`).
- **Migrations:** highest on dev is `703_g_problem_reports.sql`; open PRs #935 and #681 use other numbers. This work
  takes **704**; re-check before pushing PR 1.

## The design

- **The team folder stays what people see; the hidden repo records whole-project points.** One bare repo per synced
  folder at `.system/git/<syncId>.git`, branch `main`, invisible to the Files screen and the AI's file tools
  (`hiddenEntry`).
- **The computer runs no git** (in Trina mode). It keeps `{commit, files: path → size, mtimeMs, sha256}` of what it
  last synced, sends changed files with that commit as their base, and receives files. Nothing to install on people's
  computers; the same on macOS, Windows and Linux.
- **The server runs git** for commits, merges, gc and history rewrites.
- **Commits:**
  - a computer's send = one commit, author the sender, message in plain words: "Dion changed 5 files on their
    computer" / "Dion님이 컴퓨터에서 파일 5개를 바꿨어요" (the run's command is not in the message);
  - changes made in the team folder (Files screen, the server AI, uploads) since the last commit = one commit taken
    when the next sync starts; author the one person who made them, or "Team" with the names in the message.
- **File versions are still written:** every change the server accepts goes into the team folder through `TeamFiles`
  as the sender (actor `{ userId, turnId, via: 'sync' }`), so each file keeps its own version history as today.
- **One manifest code:** the pure parts of `server/src/devenv/snapshot.ts` (walk, skip names, caps, hash cache,
  `openFilePath`) move to `shared/src/manifest/` and serve the dev environment, the server's sync and the desktop app.

### Git on the server: system git, installed by the one list

- **Chosen: system git (2.38 or newer), not isomorphic-git.** `git merge-tree --write-tree` gives a real three-way
  merge with rename detection and a conflict list without a working tree; `git gc`, `fsck` and `fast-export` are
  needed for nightly cleanup and purge handling, and isomorphic-git has none of them. Debian 12 ships 2.39, Ubuntu
  24.04 2.43, the Command Line Tools 2.39 or newer.
- **`scripts/system/packages.json`:** `git` moves from the `devenv` group to `core` (install `always`), so the Docker
  image, `--minimal`, WSL and hosted servers all get it. `tests/unit/system-packages.test.ts` follows.
- **Office Mac:** `scripts/install-macos.sh` (and its repair) installs Apple's Command Line Tools without a dialog
  (`softwareupdate` as root) when `xcode-select -p` fails; the list's `doc-kit-mac`-style entry records it.
- **Until git is there** (an old kit, a failed install) the sync is off with one line for admins in Settings › System:
  "Project sync needs git on the server; run repair." Nothing else breaks.
- **Git runs locked down:** `GIT_CONFIG_NOSYSTEM=1`, `HOME` set to an empty server folder, `core.hooksPath=/dev/null`,
  `protocol.allow=never` (the server's git never talks to any remote), no attributes or filters, a timeout and a
  memory limit per call, one call at a time per repo.

## Where the synced folder sits

| Chat | Synced folder | Who can open it |
|---|---|---|
| Team project chat, shared or "Only me" | the project folder, or a subfolder chosen when linking | the project's people (`canSeeProject`): the chat's people by construction |
| Chat in a personal project | that personal project's folder | its owner only (its chats are never shared) |
| Solo chat, no project | `users/<me>/Synced/<chat title>/` | the person |
| Chat shared by name, no project | `shared/<chat title>/`: "Limit access", rules managed by the chat (`origin: 'chat:<id>'`) | exactly the chat's people and groups, edit |
| A room's side chat | not synced (later) | |

- **Shared by name later:** the share step moves the folder to `shared/<chat title>/` (a free name if taken) with one
  line: "Its folder moves to Shared ▸ Promo so everyone in this chat can open it." / "모두가 열 수 있도록 폴더를 공유 ▸
  Promo로 옮겨요." Rules follow the chat's people in the same save (`people-share.ts`); the Files screen shows them as
  "Managed by the chat Promo" and does not edit them there. A personal folder cannot carry rules (`access-rows.ts:47`)
  and leaves with its owner, so moving, not granting. The repo is keyed by sync id, so it moves with the folder.
- **No access, no sync:** "You can't open this chat's folder (Projects ▸ Promo), so your computer can't get its
  files. Ask Dion for access." / "이 채팅의 폴더(프로젝트 ▸ Promo)를 열 수 없어서 컴퓨터로 파일을 받을 수 없어요. Dion님께
  권한을 요청하세요." Read-only people receive only: "You can view this folder but not change it, so changes here stay
  on this computer." / "이 폴더는 볼 수만 있어서 여기서 바꾼 내용은 이 컴퓨터에만 남아요." **Guests are refused at
  link** in this version.
- **A "Limit access" folder inside** is left out of the sync and out of the repo for everyone: "Promo/finance has its
  own access and isn't synced." Checked again on every call; a folder that becomes limited later is removed from the
  repo by the purge path below.
- **The chat owner leaves the team:** project and `shared/` folders are the team's; nothing changes. A folder in the
  person's own `users/<id>/` follows the personal folder (archive: the repo goes with it; delete: the repo is deleted).

## Linking a folder: Trina sync or GitHub

The pane's folder button, when a project has no folder on this computer yet, offers two choices on one small sheet:

- **Keep in step with the team** (default) / **팀과 맞추기**: Trina's sync, everything in this plan.
- **Connect a GitHub repository** / **GitHub 저장소 연결**: for developer projects (a landing page, an app).
  - The person picks a repository from their GitHub connection (the existing connector and the server's GitHub App;
    the server lists the repositories the installation allows). Without a GitHub connection the sheet offers
    "Connect GitHub" first (the existing connector card).
  - The app records the folder as GitHub mode; **Trina's sync never reads or writes that folder**, and the turn-start
    and run syncs skip it. The project's team folder is unchanged.
  - An empty folder: the app opens a tab with `git clone <repository> .` on the pane bar for the person's own Run
    press (the person's own git and credentials: GitHub's token stays on the server, never in a terminal the AI can
    read). A folder that is already a clone of that repository is used as it is.
  - The computer needs git: if `git --version` fails (the macOS stub, Windows without Git), the sheet says "GitHub needs
    git on this computer" with GitHub's install link, and offers Trina's sync instead.
  - The AI uses real git in the terminal under #918's rules: `git add` and `git commit` may get Always; `pull`,
    `push`, `checkout` exact lines only; addresses always asked. The AI's GitHub tools (issues, pull requests) work as
    today.
  - Switching a folder between modes is a new link (the pane's existing "change folder").

## When the app syncs (Trina mode)

Only around AI runs and turns, never on a timer: a left-open app never keeps a sleeping team awake.

1. **Turn start:** when a turn starts from a desktop app that has the chat's folder linked, the server asks that app
   (the sender's, through the terminal channel) to sync before the AI starts. A 10 s wait, then the turn goes on and
   says "not synced".
2. **Before a `terminal_run`, before the Run question and the rule match:** send, then receive. A text conflict:
   nothing is typed; the result says "combine first" and lists the files.
3. **When the AI's run returns**, **again when that tab returns to its prompt** (a render that ran for minutes), and
   on `terminal_read` and `terminal_stop` of that tab: send.
4. **Stable files only:** sent when size and mtime are equal in two checks about 2 s apart.

## What can be linked, and what is never synced

- **Never the home fallback:** only a folder the person chose (`folder().chosen`). Refused: the home folder, `/`, a
  drive root, `~/Library`, `%APPDATA%`/`AppData`, the app's user-data folder, any folder holding one of those.
- **First send asks once:** "Send 412 files (85 MB) to Projects ▸ Promo?" / "파일 412개(85 MB)를 프로젝트 ▸ Promo에
  올릴까요?" **Send** / **Not now**. Both sides hold files: **Combine** / **Use the team's files** (the computer's files
  move to "Promo (before linking)").
- **Large deletes ask once:** more than 20 % of the folder's files or more than 50 files: "Delete 63 files from
  Projects ▸ Promo too?" **Delete** / **Keep them on the team**. No Always. `docs/ASKS.md`: `desktop.sync.first`,
  `desktop.sync.deletes`, `desktop.sync.pulled-code` (decision 12), `desktop.link.github`.
- **One exclusion table, both directions** (`shared/src/manifest/exclude.ts`, one test). Each segment compared after
  stripping trailing dots and spaces and ignorable code points, with `foldKey` (NFKC, lower case,
  `server/src/policy/names.ts:45`). Excluded at any depth:
  - `.git` and every `.git*` name (`.gitattributes`, `.gitmodules`, case and Unicode variants), `GIT~1`;
  - `SKIP_NAMES` (`node_modules`, `dist`, `build`, `.next`, `.venv`, `__pycache__`, `.cache`, `.turbo`, …), `.env`,
    `.env.*`, `.env-*`, `.envrc`;
  - tool settings that run programs or hold tokens: `mise.toml`, `.mise.toml`, `.vscode`, `.idea`, `.npmrc`,
    `.yarnrc*`, `bunfig.toml`, `.netrc`;
  - keys: `*.pem`, `id_rsa*`, `id_ed25519*`, `*.p12` (not `*.key`: Keynote);
  - `.DS_Store`, `Thumbs.db`; `.system` at the folder's top (sends never write `<project>/.system/`);
  - refused (the send stops with a line): a name with `:`, an 8.3 short name (`~1`), a control character.
- **Reading on the computer:** skip files with more than one link; open with `O_NOFOLLOW` and compare device and inode
  with the walk's `lstat`; walk only folders whose realpath stays under the root; never follow a symlink.
- **Received paths:** refused when absolute, with a drive letter, `\`, `..`, an empty segment or NUL, or matched by the
  table. Name collisions after `foldKey` refused on every platform (APFS too). Windows-only bad names (`CON`, `NUL`,
  `<>:"|?*`, over 260 characters) are not written and are listed in one line.
- **Server:** `subfolder` through `parseInput`, no `..` or absolute paths, `authorize(read)` on project and subfolder.

## Server

- **Migration `704_c_folder_sync.sql`:** `sync_roots(id, kind 'project'|'folder', project_id, folder_path, head,
  bytes, purge_due, created_by, created_at)`; `sync_pending(id, root_id, user_id, chat_id, turn_id, commit,
  conflicts_json, created_at, done_at)`.
- **Routes** (existing session, CSRF header, no new port; rate limit per person and folder: link 10/min, send 30/min):
  - `POST /api/sync/link {chatId, subfolder?}` → `{ syncId, folder, head, canSend, leftOut }` or a plain refusal;
    guests refused;
  - `GET /api/sync/:id/changes?since=<commit>` → changed and deleted paths since that commit, text files as one zip
    stream; media as `{path, size, sha256, version}` (fetched with the existing download route, only on request);
  - `POST /api/sync/:id/send` (zip, at most 45 MB per request, more as several) `{ base, changes, deletes, media:
    [{path, uploadId}] }` → `{ head, applied, conflicts, keptBoth }`.
  - Every call re-checks read (write for send), the limited folders inside and the chat's visibility.
- **Zip caps on real bytes:** per entry 5 MB, total 45 MB, at most 5,000 entries; a larger expanded size than
  declared is refused.
- **Applying a send** (one lock per repo, shared with track.ts's per-project queue so a server dev environment command
  and a sync never interleave):
  1. Commit the team folder's own changes since `main` (above).
  2. Build the computer's commit on `base` from the sent files.
  3. `base` == `main`: write the changes through `TeamFiles`, only where the team file's hash still equals `main`'s
     (else keep both); move `main`.
  4. Otherwise merge with `git merge-tree --write-tree` in a worker with a 10 s limit; text files over 512 KB or
     20,000 lines that both sides changed are not merged (keep both).
     - Clean: write the merged files through `TeamFiles` (same hash re-check), merge commit with both parents.
     - Text conflicts: clean files are written now; the computer's versions with conflict markers are kept for that
       chat's turn as `sync:conflicts/<path>` (a virtual place, `server/src/files/virtual.ts`), text marked as data;
       a `sync_pending` row. The AI writes the combined files into the team folder with its usual edit tool; the next
       sync commits them as the merge (parents: team commit and the computer's commit). Left 24 h: the team version
       stays, the computer's becomes a conflict copy, and the chat gets one step line: "Raka's changes to index.html
       are kept as index (Raka's computer).html."
     - Binary or media both changed, or the merge timed out: keep both ("logo (Raka's computer).png").
  5. **Moves:** a delete and a create with the same sha256 in one send are one Files move.
  6. **Edit against delete:** the edit wins on either side.
  The AI asks people only when it cannot tell which change is wanted, in its answer.
- **Media and size (decision 5):** pictures, video and audio over 1 MB and any file over 5 MB are never in the repo;
  they go through the chunked uploads as plain team files and are listed, not downloaded, on other computers ("2 new
  videos on the team", fetched with one press). Files over 20 MB sent by sync keep only their latest version.
- **Size cap:** 1 GB of repo per synced folder (media are out, so this is code and text); over it a send is refused with
  one line and the files stay on the computer. Repos count toward the plan's storage (`assertStorageRoom`).
- **Nightly gc:** `git gc --prune=now` per repo after the nightly backup, under the repo's lock.
- **Backup:** `.system/git/` is in the team archive. The backup takes each repo's lock while it copies that repo
  (small, since media are out), so refs never point past the copied objects. The team export zip leaves `.system` out
  as today.
- **Purge handling:** when content leaves the team for good (a Files purge from the trash, trash expiry, a version
  purge, account deletion, a folder becoming limited), the affected repos get `purge_due`. The nightly job **re-roots**
  each such repo from the current folder: a new repo whose first commit is the folder as it is now ("History restarted
  because files were permanently deleted" / "파일이 영구 삭제되어 기록을 새로 시작했어요"), the old repo deleted. It runs
  only when the purged content is in that repo's history (checked with `git rev-list --objects` against the purged
  hashes), so routine trash expiry of files the repo never held costs nothing. Computers with an old base resend as
  "Combine". Account deletion and limited-folder cases run at once, not nightly.
- **The server's dev environment** (track.ts): a sync apply records its writes as outside edits during a box command,
  so the existing conflict-copy rule applies.
- **Audit:** `sync.send`, `sync.receive`, `sync.restore`, `sync.reroot` (counts, sizes, chat, turn; no file names, no
  content).

## Whole-project history and restore (web)

No new pile of buttons: the folder's existing menu on the Files screen gets one entry, **Version history**, the same
words and dialog as a file's (`files.history`, `web/src/pages/Files.tsx`), shown only for a synced folder.

- **The list:** one row per point, newest first: "Dion · 5 files · today 14:02" / "Dion · 파일 5개 · 오늘 14:02"; a
  row opens to the file names (who changed which files together). Merges read "Dion and Raka's changes combined".
- **Restore the whole folder to this point:** the row's one action, "Restore the folder to this point" / "이 시점으로
  폴더 되돌리기", confirmed in the dialog's usual way. It writes that point's files through `TeamFiles` as the person
  (each replaced file keeps its version, removed files go to the trash), as one new commit "Dion restored the folder to
  today 14:02". Nothing is lost: restoring is itself a point that can be undone the same way. Media are not in the
  repo: the dialog says "Videos and pictures stay as they are."
- Who: people who can edit the folder. Readers see the list only.

## Code pulled from others and Always allow (decision 12)

- The sync is the app's own action, never a `terminal_run`: not on the bar, no rule, no Always. The AI cannot start
  or redirect it: the address is the team window's origin plus the chat id, the request uses the team page's session,
  nothing is read from the folder, no `.git` is written there. #918's git rules are unchanged.
- **Receive before rule matching.** If it brought another person's change to a non-media file since this person's last
  run in that folder, the next run a rule would allow is asked once, with no Always on that question: "Raka changed
  package.json and scene2.js since your last run." / "지난 실행 뒤로 Raka님이 package.json, scene2.js를 바꿨어요."
  Media-only changes keep the rule. This narrows Rule A for code from someone else: an `npm run *` rule would
  otherwise run a teammate's new script with no click.
- **HyperFrames renders are code under this rule.** The render's headless Chrome keeps its sandbox on and reads no
  `file://` outside the project folder; a test checks the flags.
- GitHub mode: the person pulls by their own (exact-rule) `git pull`, so the same reasoning is already covered by
  #918.

## What people see

- **Pane:** "Last synced 2 min ago" / "2분 전에 맞춤"; from a local scan: "3 changes on this computer not sent yet" /
  "이 컴퓨터의 변경 3개를 아직 안 올렸어요." GitHub mode: "Uses GitHub: owner/repo" and nothing else.
- **The run's step, seen by everyone in the chat:** "Got 3 changes from the team · sent 5" / "팀 변경 3개 받음 ·
  5개 올림"; "Dion and Raka both changed index.html. Trina combined them." / "Dion님과 Raka님이 index.html을 둘 다
  바꿨어요. 트리나가 합쳤어요."
- **Offline:** "Not synced: the team server can't be reached. Changes are sent at the next run." The run still goes.
- Never shown in Trina mode: git, commit, merge, push, pull. Five languages.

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
| 1 | `feat/folder-sync-server` | `git` to the `core` group; install-macos.sh Command Line Tools; migration 704; `server/src/sync/` (repos, commits, merge worker, apply, conflicts place, caps, rate limits, audit); backup lock; nightly gc; purge re-root; `shared/src/manifest/` (moved from `devenv/snapshot.ts`, dev environment switched, no behaviour change); decision file | minor: new API and a server capability; root update for the package list |
| 2 | `feat/folder-sync-desktop` | project chats (shared and "Only me"): the four sync moments, link checks, the asks, decision 12, status line, media list, i18n, `docs/ASKS.md`, `changes/folder-sync.md`; #919's heavy-jobs prompt line gains "a synced folder already has the project's files; `terminal_files` is for other files" | minor: new desktop behaviour |
| 3 | `feat/folder-history` | web: the folder's Version history and "Restore the folder to this point"; server restore route | minor: new visible feature |
| 4 | `feat/folder-github-link` | the link sheet's "Connect a GitHub repository", repository list through the existing GitHub App, the clone line, GitHub mode skips sync | minor: new choice in the desktop app |
| 5 | `feat/folder-sync-solo` | solo chats without a project, chats shared by name, the move to `shared/<title>` with managed rules | minor: new behaviour on sharing |

Order: 1, then 2, then 3, 4 and 5 in any order. Each goes into the day's batch, never queued alone. Desktop PRs run the
desktop e2e and the Mac and Windows jobs before queueing.

**Later (listed only):** "Export a Trina project to GitHub"; an AI tool to restore a folder to a point; dropping only
the purged files from history instead of re-rooting; room side chats; "Undo this run" as its own action.

## Decisions

- New: `docs/decisions/20261202-folder-sync.md` (PR 1): the repo per synced folder, one sync = one commit, system git
  from the one list, the computer runs no git, merge and conflict rules, media split, exclusion table, purge re-root,
  the folder per chat kind and the move on sharing, decision 12 (Rule A narrowed for others' code), GitHub mode.
- Changes: [20261201-terminal-shared-heavy-jobs](../../decisions/20261201-terminal-shared-heavy-jobs.md) (#919):
  "there is no folder sync" no longer holds for linked folders; Rule A narrowed by decision 12.

## Risks

- **Migration 704** (re-check). **Root update** for `git` in `core`; office Mac Command Line Tools install can fail
  (sync off with a line, nothing else breaks).
- **Permissions:** checked on every call; limited subfolders left out and purged from the repo; managed rules follow
  the chat in one transaction.
- **Security:** exclusion table, path checks, no links, git locked down with no network, decision 12, GitHub token
  never on the computer.
- **Clobbering:** writes only when the hash still matches; else keep both.
- **Load:** merges in a worker with time and size caps; rate limits; zip caps; 1 GB per repo; nightly gc.
- **History loss on purge:** a re-root drops whole-project points before it (file versions keep their own rules); the
  restart line in the list says why.

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`,
  `tests/unit/system-packages.test.ts`.
- PR 1, `tests/unit/b-sync-*.test.ts`: link refusals (no read, guest, `..`, absolute); limited subfolder left out and
  re-checked; one send = one commit authored as the sender with the plain message; team-folder changes committed at
  sync start; versions written with `via: 'sync'`; hash changed meanwhile → keep both; merge clean, text conflict,
  over size, timeout; moves; edit against delete; zip caps; rate limits; exclusion table and `.system` refused on
  send; over 20 MB keeps no history copy; `sync:conflicts/` only for that chat's turn and marked as data; 24 h
  fallback line; git environment (no hooks, no network, no system config); backup lock; gc keeps `main`; purge re-root
  only when the purged hash is in the repo, and the purged bytes are gone after it; git missing → sync off line;
  track.ts and sync share one queue; migration 704 up.
- PR 2, `tests/unit/e-folder-sync.test.ts`, `desktop/e2e/folder-sync.spec.ts`: no sync on the home fallback or refused
  folders; first-send and large-delete asks; exclusion table both ways with `foldKey`, trailing dots, `GIT~1`, `:`;
  links skipped; bad received paths refused; fold collisions refused, also a case-only rename (`Logo.png` →
  `logo.png`); sync before the Run question and "combine first" with nothing typed; send at prompt return; unstable
  files wait; turn-start sync; decision 12 ask once with no Always, media-only keeps the rule; media listed, not
  downloaded; offline text; two people on two computers, a conflict combined by the AI; Codex and API engines get the
  same result text.
- PR 3: the folder list and file names per point; restore writes versions and trash and is undoable; readers see only
  the list; the media line.
- PR 4: the sheet's two choices; repository list through the GitHub App; clone line on the bar; GitHub mode never
  synced; no git → the line and Trina's sync offered; the token never reaches the computer.
- PR 5: solo folder; sharing by name moves it with versions and repo; managed rules follow the audience and are
  read-only on the Files screen; creator deleted: the folder stays.
- Real use before "done": two computers, one HyperFrames project, a render on each, on qa.trina.app; a restore to an
  earlier point there.

## Review changes (2026-12-02)

All must-fix, critical, high and medium items of the product and security reviews are in (sync before the Run
question and at turn start and prompt return, stable-file check, home fallback and system folders refused, first-send
and large-delete asks, one folded exclusion table both ways, link and path checks both sides, merge caps in a worker,
zip caps, rate limits, limited subfolders left out, hash re-check before write, moves by hash, edit beats delete,
renders not auto-downloaded, only the latest copy over 20 MB, "Last synced" wording, guests refused at link, managed
rules for `shared/<title>`, the 24 h fallback line, `*.key` kept for Keynote). The owner then kept the hidden git, so
the gc, backup lock, size cap and purge items apply in full (security item 11: purge handled by re-root).

## Open questions for the owner

None. All were decided on 2026-12-02 (decisions 2, 5, 11, 12, 13 above).

## Result

Filled in at the end.
