# A synced folder's whole-folder history and restore on the Files screen

- Date: 2026-12-03
- Status: accepted
- Supersedes: none
- Branch: feat/folder-history (PR 3 of the plan `docs/AGENTS/plan/20261202-0756-terminal-project-git.md` on the branch
  `plan/terminal-project-git`, "Whole-project history and restore (web)"; owner decisions of 2026-12-02, code owner
  pras, product owner Dion). Builds on [20261202-folder-sync.md](20261202-folder-sync.md).

- **Ask:** the team must see who changed which files of a synced project together and put the whole project back to an
  earlier point, in the Files screen's earlier-versions style, never as git.
- **Rule:**
  - **Where:** the folder's existing menu on the Files screen gets one item, **Version history** (the same words as a
    file's). It shows only for a folder the server keeps the history of (`sync_roots.mode = 'trina'`): never for a
    folder that is not synced and never for GitHub mode (later). `GET /api/sync/folders` lists the synced folders the
    person can read; the Files tree routes do not change.
  - **Who:** the person must read the folder for the list and the file names, and change it for restore and "Start the
    history again". A person who can only read sees the list only. A guest sees nothing (as for every sync call). Every
    call checks the folder again; the Files screen has no chat, so no chat is checked.
  - **The list:** main's first parents, newest first, 30 a page. One row per point: who, how many files, when. A row
    opens to its file names (added, changed, deleted). Commits hold user ids only; names are read now, so a renamed
    person shows the new name and a deleted account shows "Former member" / "이전 멤버". A team-side point with no known
    person reads "The team". A merge reads "Dion and Raka's changes combined". A restore reads "Dion restored the folder
    to today 14:02". A start-again reads "Dion started the history again", and the list says earlier points were
    removed. Files in limited subfolders and paths in `purge_due` are never counted or named.
  - **Restore,** under the folder's lock (the project's queue, as every sync call): (1) the team folder's own changes
    become a point first; (2) every open `sync_pending` row is closed: each waiting file of that computer's commit is
    kept as a conflict copy next to the file, the ref is deleted (`closePending`, also for the merge's 24 h expiry);
    (3) the point's tree without `purge_due` paths, with the limited subfolders as main has them, passes `validTree`;
    (4) only files the repo keeps change: a changed file is written back through TeamFiles as the person (it keeps its
    version), a file main has and the point has not goes to the team trash. Media, large files and excluded names are
    not in the repo and stay as they are; the dialog says "Videos and pictures stay as they are". A path that is a
    folder or a large file now is left as it is; (5) journal first, then the writes, then one new commit authored by
    the person (trailer `Sync-kind: restore`, `Restored-to`, `Restored-to-time`), main moves by compare-and-swap. The
    restore is itself a point, so it can be restored back. A file someone saved on the Files screen during the restore
    keeps that person's version; the point's version becomes a conflict copy.
  - **Authoritative for deletes:** a computer still on a point before the restore gets `needsCombine` for a file the
    restore removed; the server never writes that file back. (Keeping the computer's version as a conflict copy is the
    merge's work, PR 1b, and the desktop app's, PR 2.)
  - **Received code (decision 12 / C1):** `GET /api/sync/:id/changes` lists the restores between `since` and `head`
    (`restores: [{ commit, by, at, to }]`). The desktop app (PR 2) sets the folder's received-code flag for each one,
    also on the computer of the person who pressed it.
  - **Start the history again** (the way out at the 1 GB cap): the folder now becomes the only point (no parents,
    `Sync-kind: restart`), every earlier point and every pending ref is removed, and the repo is packed again so its
    size goes down. Old main maps to the new point in `sync_idmap`, so an up-to-date computer needs no combine. The
    confirm says what it removes. Audit `sync.reroot` with reason `restart`.
  - **Storage:** the dialog shows the history's size and its 1 GB limit, and says when it is full. Admin › System ›
    Storage shows "Project history" as its own line.
  - **Asks:** two new screen confirms, `ui.files.folderRestore` and `ui.files.folderRestart` (docs/ASKS.md). The single
    file restore goes at once with no confirm (decision 20261123-do-then-undo); a whole-folder restore changes many
    people's files at once and every synced computer receives it, so it asks first.
- **Why:** the plan's design, with the open points decided below.
- **Decided here (the plan was open or different):**
  - `purge_due` had no format (PR 1c owns it): JSON `[{ "path", "sha256" }]`; paths in it are left out by path now.
  - "Start the history again" shows for every editor, not only at the cap: the confirm says what it removes.
  - Conflict copies made when a restore closes pending rows are written after the team-side point, so they show in the
    next team-side point, not in the restore point. A restore of the point before the restore moves them to the trash.
- **Left out:** an AI tool that restores a folder (plan "Later"); GitHub mode.
