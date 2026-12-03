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
  - **A base that is not `main`** (the team changed something since the computer's last sync, or an unknown point):
    nothing is written. The answer is `needsCombine` with `main` and the sent paths the team changed too. The computer
    receives first and sends again on the new point. Merging comes in PR 1b.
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
  - PR 1b: the merge (`git merge-tree --write-tree` in a worker with time and size caps), invented names and
    file/folder conflicts as keep-both, `refs/pending/<id>` with `sync_pending`, the `chat:sync/` place, the 24 h
    fallback.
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
  - **Only a folder the person chose** (`folder().chosen`), never the home fallback. Refused: a drive root, the home
    folder, the apps' data, the app's own user data, or a folder that holds one of those.
  - **Asks** (`docs/ASKS.md`): `desktop.sync.first` (Send / Not now; both sides hold files: Combine / Use the team's
    files, the computer's files move to "<name> (before linking)"), `desktop.sync.deletes` (more than 50 files or 20 %),
    `desktop.sync.pulled-code`. The turn-start sync never asks.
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
    entry in `SyncChangesList.restores` (PR 3). Written to disk before the files, with a receive journal. While set:
    the next run a rule would allow asks, no Always is offered on any Run question, and every Run question shows "The
    team changed … since your last run." Cleared only by a run the person answered by a click, never while code is held.
  - **Hold (C2):** while a terminal tab that started in the folder has a child process of its shell (prompt helpers
    such as gitstatusd do not count; the process table cannot be read: counted as running), received code waits in the
    app's own folder and the pane says so; media are written at once. Held code is written at the next moment with
    nothing running, and the flag is set again then. Editors are not covered: the first-link question says an editor
    may run a received config file.
  - **Media:** media over 1 MB, files over 5 MB and the pictures of a folder with more than 200 go as upload sessions
    with their base hash; on other computers they are listed on the pane ("Get them"), never downloaded by themselves.
  - **What people see:** the pane's line (last synced, not sent yet, waiting, offline, read only, media, left-out
    folders, paths not written); the run's step "Got 3 changes from the team · sent 5" for everyone in the chat
    (counts only). Never git words.
- **Left out on purpose:** `systemd-run --scope` for the memory limit. A server that runs as a system service cannot
  start a scope without privileges, so the runner watches the resident memory instead.
- **Tests:** `tests/unit/b-sync-git.test.ts` (the runner's environment, hooks, network, attributes on git below 2.43,
  git missing, time limit; validTree; media; zip caps), `tests/unit/b-sync-routes.test.ts` (link refusals, limited
  subfolders, one send = one commit, team-side commits, versions, keep both, needsCombine, refusals, deletes, media
  over 20 MB, head cache, one queue with the dev environment, storage line, journal recovery, keyed by id, rate limits).
- **Version impact:** minor: new API and a server capability. Old apps never call the new routes.
