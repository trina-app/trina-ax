# A project chat's folder is kept in step with the team folder; a hidden git repo on the team server records whole-project points

- Date: 2026-12-02
- Status: accepted
- Supersedes: none
- Branch: feat/folder-sync-server (PR 1a of the plan `docs/AGENTS/plan/20261202-0756-terminal-project-git.md` on the
  branch `plan/terminal-project-git`; owner decisions of 2026-12-02, code owner pras, product owner Dion)

- **Ask:** several people work on one code-made video project (HTML/JS and media) from their own computers through
  shared chats. Today the only bridge copies single files and never overwrites, so versions tangle. The team must see
  who changed which files together and put the whole project back to an earlier point. People never see or type git.
- **Rule (the server part, built in PR 1a):**
  - **One bare repo per synced folder** at `<team>/.system/git/<syncId>.git`, branch `main`. It is hidden from the
    Files screen, the AI's file tools and the run sandbox (`.system`). The team folder stays what people see; file
    versions are still written through Files.
  - **The computer runs no git.** It keeps a manifest of what it last synced and sends changed files with that point as
    their base. The server runs git: system git 2.38 or newer, from the one package list (PR 0a). macOS: only the
    Command Line Tools' git, never Apple's `/usr/bin/git` stub. No usable git: the sync is off, and Admin › System says
    "Project sync needs git on the server; run repair". Nothing else stops.
  - **One git runner** (`server/src/sync/git.ts`): an empty environment with a fixed `PATH`, an empty `HOME`, `LANG=C`,
    no system or global config, and `gitEnv()`'s settings with the sync's own pairs appended to one `GIT_CONFIG_COUNT`
    list (no hooks, no remote of any kind, no attributes file, `attr.tree` = the empty tree, no automatic upkeep, small
    pack windows, one thread). Nothing from the server's own environment reaches git. `--git-dir` always, `-z`
    listings, `--` before paths, a time limit per call, and a memory limit (the call's process group is killed when its
    resident memory passes 512 MB). Below git 2.43, `attr.tree` does nothing; the tree rules refuse every `.git*` name
    at any version, so no `.gitattributes` gets into a repo.
  - **Synced folders are kept by id:** the project (`sync_roots.project_id`), and a `folders` row for a subfolder. The
    path is read at each call, so a folder move or a trash restore needs no follow-up.
  - **What can be linked:** a project chat's folder or a subfolder of it, by someone who sees the chat and can read the
    folder. Refused: a guest, a chat with no project (solo chats and chats shared by name are not synced in v1), a
    folder in the trash, a subfolder name the exclusion table refuses, a subfolder inside a limited folder.
  - **Every call checks again:** the chat (`chatFor`), the folder access (read for receive, write for send), the
    limited subfolders inside (left out of every list and refused in sends; `leftOut` names only those the person can
    read). Rate limits per person and folder: link 10, send 30, receive 60 a minute.
  - **One sync = one commit.** A send is one commit authored as `<userId> <userId@users.invalid>` (never a name or an
    e-mail address), with a plain message ("5 files changed on a computer"). Changes made in the team folder since the
    last commit are one commit at the start of the next sync ("2 files changed on the team"), with the same filters as
    sends. Names are found when the history is shown (a later version).
  - **validTree** checks every tree before it is used: only files of mode 100644 or 100755 (no links, no
    submodules), every path passes the exclusion table (`shared/src/manifest/exclude.ts`) and the bad-path rules, and no
    two paths fold to one name. A tree that fails is not used; an audit row `sync.refused` says why (no names).
  - **Sends write through Files as the sender** (`tool: 'sync'`, file event detail `via: 'sync'`): text through
    `save()` with the sha256 of the file as `main` has it; bytes through the new `TeamFiles.writeIfUnchanged()`. A file
    is written only if the team file still has that content; else both are kept, the computer's version named by
    `conflictCopyName`. A file over 20 MB keeps no earlier version.
  - **Journal first.** Before the writes, a `sync_journal` row holds main before, the commit main moves to, and every
    write. main moves (compare-and-swap) only after every write. Start-up finishes a row whose writes are all done, and
    rolls back the others (main stays; the files already written are team changes that the next sync records).
  - **One writer per repo:** the project's queue of the dev environment (`devenv/track.ts inProjectQueue`), so a box
    command and a sync never interleave.
  - **A base that is not `main`** (PR 1b, `server/src/sync/merge.ts`, `pending.ts`, `place.ts`): the computer's
    commit is made on its base (its files exactly), then merged into `main` with `git merge-tree --write-tree -z`
    through the one git runner, with a 10 s limit (git is its own process: that is the worker).
    - Before the merge: a file both sides changed that is over 512 KB or 20,000 lines, not UTF-8 text, or a picture,
      video or audio file is kept both (the team file stays, the computer's version is a conflict copy).
    - More than 1,000 added and deleted paths: rename detection off (`-c merge.renames=false`). git 2.38-2.49 do not
      read it in merge-tree; there `merge.renameLimit=1000` still stops the costly inexact rename detection.
    - The result is read by each conflict's type. `modify/delete`: the edit wins, except over a delete that a folder
      restore made (the restore is authoritative for deletes): then the edit is a conflict copy. The merge takes a
      `deletedByRestore` check for this; the restore PR (PR 3) passes it. `binary`: keep both. Every other
      conflict (file/folder, rename/rename, rename/delete, folder renames) and every path that is in neither side
      (git makes up names such as `d~<commit>`) becomes keep-both before `validTree`: the team's shape stays, and the
      computer's entry stays at its own path when that path is free, else it is a conflict copy (the part of the path
      that clashes gets the conflict-copy name). The merged tree then passes `validTree`.
    - Timeout: a merge by path with no content merge (one side changed it: that side; both: keep both; edit against
      delete: the edit wins).
    - Clean: the merged files are written as conditional writes as above, and `main` gets a merge commit (parents:
      `main` and the computer's commit). A delete and a new file with the same sha256 are one Files move (also on the
      fast path).
    - Text conflicts: the clean files are written now and the team file stays; `main` gets a commit with one parent.
      The computer's commit is kept at `refs/pending/<id>`, the merged tree with conflict markers at
      `refs/pending-markers/<id>`, and a `sync_pending` row lists each path with three blobs. That chat's turn reads
      the markers at `chat:sync/<id>/<path>` (read only, fenced and marked as data, never for a sub-agent or another
      chat, and only while the person can read the folder) and writes the combined file into the team file with its
      usual edit tool. The next sync (any call) sees every path of the row combined (the team blob changed and holds
      no conflict marker, or the file is gone) and records the team-side commit as the merge (parents: `main` and the
      pending ref), then deletes the refs. Each send with text conflicts gets its own row.
    - 24 h with no combine (checked at each call under the lock and by an hourly timer): the team file stays, the
      computer's version becomes a conflict copy written as the sender, the refs are deleted, and the answer of that
      turn (or the chat's newest answer) gets one step line: "Raka's changes to index.html are kept as index (Conflict
      copy - Raka 2026-12-02 14.05).html." In a shared chat the file names reach only people who may see them.
      `closePendingAsCopy` is the one way to close a row this way (the folder's restore uses it too).
    - The answer's `own` is the computer's own commit. After a merge `head` holds bytes the computer did not send, so
      the computer receives changes since `own` before it uses `head` as its base: every byte from someone else (a
      teammate, the merge, the AI's combine) arrives as a received change, whoever the commit author is (decision 12).
    - A file the repo does not keep (media over 1 MB, a frames folder's pictures) sent in the zip on an older base
      has no base in the repo: it is kept both when the team has that file. The app sends such files as media
      uploads with `baseSha256` (written only when the team file still has that hash).
    - An unknown base (not in the repo; the id map comes in PR 1c) and a null base on a folder with files: nothing is
      written; the answer is `needsCombine` with `main` and the sent paths the team changed too.
  - **Media by content, not by name.** A picture, video or audio file only when its first bytes say so and the
    extension agrees; SVG, HTML, XML and unknown content are code. Media over 1 MB and any file over 5 MB never go into
    the repo; they are sent as chunked uploads (one held upload per file, placed by the send) and listed, not sent, to
    other computers. A folder with more than 200 pictures keeps its pictures out of the repo (rendered frames).
  - **The upload type check applies** (`uploads/file-type.ts`) in both directions: a file with a Windows program or
    script name, a native program, or a page named as a picture is left out of the send and listed (`refused`), and
    the team-side walk leaves the same files out of the repo. One such file never stops the folder's sync.
  - **A personal project's folder** also takes the person's own-folder queue first (the order of the box commands).
  - **Zip caps on real bytes:** each entry at most 5 MB, 45 MB and 5,000 entries in all; an entry must inflate to its
    declared size and check sum. Refused: two entries with one name (also after NFC), a central-directory name that
    differs from the local-header name, a name that is not UTF-8, a link or special entry.
  - **Size:** 1 GB of repo per synced folder; over it a send is refused (`repo_full`). Repos count toward the plan's
    storage and have their own line in the storage use (`projectHistory`).
  - **Audit:** `sync.link`, `sync.send`, `sync.receive`, `sync.refused`, `sync.recover`: counts, sizes, chat and turn,
    never a file name or content.
- **Why:** the owner wants whole-project version management on the team's own server, with no outside service and the
  same folder permissions as team files. A git repo per folder gives points that cover the whole project and who
  changed which files together. System git, not isomorphic-git, because merges, upkeep, purge and backup need
  `merge-tree`, `gc`, `fsck`, `commit-tree` and `bundle`.
- **Later PRs of the plan (not in this one):**
  - PR 1c: purge by `(path, hash)` with `sync_idmap`, `purge_due` hidden at once, the crash-safe swap, backup by `git
    bundle` under the lock, nightly repack. Until then the backup copies `.system/git` with its normal file walk.
  - PR 2 (desktop): the sync moments, the asks, the received-code flag (Rule A narrowed for any received code), hold
    received code while something runs in the folder, safe writes, never overwrite a local edit.
  - PR 3 (web): the folder's Version history, restore the folder to a point, start the history again; the "project
    history" line in Admin › System.
  - Later: GitHub mode, solo chats and chats shared by name.
- **Desktop app (PR 2, branch feat/folder-sync-desktop, 2026-12-03):** `desktop/src/main/sync/`, hooks in
  `desktop/src/main/terminal.ts`, the turn-start call in `server/src/chat/folder-sync-turn.ts`.
  - **Moments, never a timer:** at turn start (the server sends BrowserCall tool `folder_sync` to an app of pane
    version 4, `TERMINAL_BRIDGE_VERSION_SYNC`, when the chat's project has a synced folder; it waits 10 s, then the AI
    is told "not synced"); before each terminal_run, before the Run question and the rule match (send, then receive;
    `needsCombine`: receive, then send again once; text conflicts: nothing is typed, the result says "combine first"
    and points at `chat:sync/`); after the run returns; when that tab is back at its prompt (no child process of its
    shell). Not on terminal_read or terminal_stop. A waking server is waited for up to 60 s (8 s at turn start).
    "Text conflicts" are every text conflict of the chat that still waits, not only one this sync's send made: the
    changes list names them (`SyncChangesList.waiting`, 2026-12-06) and the app keeps them in the folder's state, so a
    conflict the turn-start sync made holds the run right after it and the pane shows the waiting line, never "Synced
    just now" (Linux app QA of 0.40.0: a team-side edit in Files).
  - **Only a folder the person chose** (`folder().chosen`), never the home fallback. Refused: a drive root, the home
    folder, the apps' data, the app's own user data, or a folder that holds one of those.
  - **Asks** (`docs/ASKS.md`): `desktop.sync.first` (Send / Not now; both sides hold files: Combine / Use the team's
    files / Not now, each its own button; "Use the team's files" moves the computer's files to "<name> (before
    linking)"; not asked while something runs in or around the folder), `desktop.sync.deletes` (more than 50 files or
    20 %), `desktop.sync.pulled-code`. The turn-start sync never asks. The team folder is named in words ("Projects ›
    Spring promo"), never its path.
  - **Reading:** the walk never follows a link, skips hard links, walks a folder only when its real path is the path
    walked; the exclusion table both ways; each file from one handle (`O_NOFOLLOW`, then the handle's device and inode
    must be the walk's). Windows: Node has no `O_NOFOLLOW` or `FILE_FLAG_OPEN_REPARSE_POINT`; the walk's lstat refuses
    reparse points and the handle's device and file id must be the walk's.
  - **Safe writes (H3):** lstat of every parent from the root (a real folder, the root's device), a temp file made
    with O_EXCL in the parent, the parents checked again by device and inode, then the rename; a link or folder at the
    target is never replaced. A failed check writes nothing and lists the path on the pane. Deletes go to the system
    trash after the same checks, else to the app's own folder (30 days); never a hard delete.
  - **Never over a local edit:** a received file whose local hash differs from the manifest goes beside it as
    "name (Team version <date>).ext". A received delete of a locally changed file keeps it as "name (Your version
    <date>).ext", so a restore's delete is never undone by the next send.
  - **Received code (C1, decision 12):** any received byte change to a non-media file (magic bytes: SVG, HTML, XML and
    unknown content are code) that is not an exact echo of the last hash this computer sent for that path sets the
    flag; also a received delete, the first link's receive, "Combine", "Use the team's files", a conflict copy, and any
    entry in `SyncChangesList.restores` (PR 3). A file with the exec bit is code, never media; media are never written
    with the bit. Written to disk before the files, with a receive journal. **Per folder by real path**
    (`desktop/src/main/sync/flags.ts`, review of #1028 H3), not per chat state: every terminal_run, from any chat or
    project (a subfolder chat, the home-folder fallback), checks every flag whose folder is inside or above its start
    folder or a `cd` target (a `cd` that cannot be told counts every folder). While one applies: the run asks, no Always
    is offered, and the Run question shows "The team changed … since your last run." and the editor line. Cleared only
    by a click on a run that a rule or the read-only set would have let through without the flag, started in the
    flagged folder (H2); a click on a run that is asked anyway clears nothing; never while code or deletes are held for
    that folder by any sync state. From the flag check until the line is typed, a receive into the folders the run
    reaches holds its code and deletes (M4); the flag is written before that hold check.
  - **Hold (C2):** while a terminal tab that started in the folder, under it or in a folder that holds it has any
    process under its shell, at any depth (prompt helpers such as gitstatusd do not count, their children do; the
    process table cannot be read: counted as running), or an AI run waits to be typed there, received code and received
    deletes wait in the app's own folder and the pane says so; media are written at once. They are done at the next
    moment with nothing running, and the flag is set again then. Editors are not covered: the received-code Run
    question says an editor may run a received config file.
  - **Media:** media over 1 MB, files over 5 MB and the pictures of a folder with more than 200 go as upload sessions
    with their base hash; on other computers they are listed on the pane ("Get them"), never downloaded by themselves.
  - **What people see:** the pane's line: line 1 is the status ("Synced 2 min ago" / "2분 전 동기화됨") and the single
    most urgent item; the rest (not sent yet, waiting, read only, media with "Get them" right after it, left-out folders,
    paths not written, ...) behind "Details"; "Choose folder" when the folder is gone or refused. One word everywhere:
    sync / 동기화. The run's step "Got 3 changes from the team · sent 5" for everyone in the chat, or, when files wait
    for the AI's combine, "Dion and a teammate both changed index.html. Trina combines them." (the other person is not
    named: the server's list has no authors per file). Never git words.
  - **The Chrome extension is not touched:** `folder_sync` and the sync counts live in `shared/src/api/browser-app.ts`
    (`AppBrowserCall`, `AppBrowserResult`), used by the server's relay, `ws.ts`, `desktop-bridge.ts` and the desktop
    app; `shared/src/api/browser.ts`, which the extension bundles, is unchanged, so no Web Store release is needed. The
    long-poll fallback (`GET /api/browser/calls`, browser.ts's contract) does not offer `folder_sync`.
  - **With the server changes of #1036 and #1048 (2026-12-05):** every zip entry and every delete carries `bases`
    (the team file's sha256 this computer last had). A delete the team does not take (`notDeleted`) leaves the
    manifest, so the receive brings the team's file back and the delete is not sent again; the pane says so. `full`
    in changes and the refusals `storage_full`, `too_many_roots` and `nested_root` have their own pane lines. A list
    counted from the start (`since: null`, also after the team's history started again) is a fresh start: a file whose
    team version is this computer's base is not written (a local edit or delete is sent), a file the team no longer has
    stays on this computer only (`localOnly`: never sent as new, never deleted), and a differing local edit keeps the
    team's version beside it. A synced folder that is gone or is now a link is not synced at all (`missing`), so it is
    never sent as every file deleted.
- **Combine counts only after the read (batch 2026-12-05):** a text conflict is combined only when the team file was
  written after that chat's turn read it at `chat:sync/<id>/<path>` (`sync_pending.read_json`, migration 708). A team
  file changed with no such read (an edit in Files, another chat's AI) closes the row as a conflict copy at once
  (`closePendingAsCopy`, why `edited`). Every main-AI turn of a chat with waiting conflicts is told to combine them
  first (`chat/prompt.ts` folderSyncLines).
- **Known limit:** the person's own Claude Code or Codex CLI, using the trina-chrome tools on their computer, can run
  commands in a synced folder without the received-code flag (decision 12): the flag is checked only by the desktop
  app's own terminal runs. Their own tool's permission prompts apply there.
- **Left out on purpose:** `systemd-run --scope` for the memory limit. A server that runs as a system service cannot
  start a scope without privileges, so the runner watches the resident memory instead.
- **Tests:** `tests/unit/b-sync-git.test.ts` (the runner's environment, hooks, network, attributes on git below 2.43,
  git missing, time limit; validTree; media; zip caps), `tests/unit/b-sync-routes.test.ts` (link refusals, limited
  subfolders, one send = one commit, team-side commits, versions, keep both, needsCombine, refusals, deletes, media
  over 20 MB, head cache, one queue with the dev environment, storage line, journal recovery, keyed by id, rate limits),
  `tests/unit/b-sync-merge.test.ts` (clean merge, text conflict and its combine, over size, binary, timeout,
  file/folder, rename/rename, edit against delete, moves, the 24 h fallback, rename detection over 1,000 paths) and
  `tests/unit/b-sync-place.test.ts` (`chat:sync/`: the chat's own turn only, fenced as data, read only, no sub-agent).
- **Version impact:** minor: new API and a server capability. Old apps never call the new routes.
