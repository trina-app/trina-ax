# A project folder can use a GitHub repository instead of Trina's sync

- Date: 2026-12-05
- Status: accepted
- Supersedes: none
- Branch: feat/folder-sync-github (PR 4 of the folder sync plan, owner decision 13; plan
  `docs/AGENTS/plan/20261205-1010-folder-sync-github.md`, stacked on #1028)

- **Ask:** developers already keep their code in GitHub. When a project chat's folder is linked, the person picks
  "Keep in step with the team" (docs/decisions/20261202-folder-sync.md) or "Connect a GitHub repository". GitHub is then
  the sync: Trina never sends or receives that folder, and the AI uses real git in the terminal under #918's rules.
- **Rule:**
  - **One mode per project, on the server.** `sync_github` (migration 706 (705 is taken by #1092)): the project, `owner/repo`, who set it. The
    first editor who links decides; every later computer follows. A reader never decides: the first Trina link of a
    project needs edit access too (`read_only`). A project with a `sync_github` row is refused by `POST /api/sync/link`
    (`github_mode`); a project with a `sync_roots` row cannot be set to GitHub (`mode_set`). Each check runs with no
    await before its insert. Not `sync_roots.mode`: 704's `CHECK (mode IN ('trina'))` changes only by rebuilding that
    table, and dropping it in the migration (foreign keys on) would cascade-delete its pending, journal and id-map rows.
  - **The repository list uses only the requester's own personal GitHub connection** (`Integrations.githubReposOf`):
    scope `personal`, owner = the requester, signed in through the server's GitHub App (one made from a team template
    counts: it is the person's own sign-in). Never a team connection, never another person's, whatever the person may
    use. GitHub's `GET /user/installations` and `GET /user/installations/{id}/repositories`, at api.github.com only (10
    installations, 3 pages each). A picked repository must be in that list. The token never leaves the server.
  - **Names:** owner and repo match `^[A-Za-z0-9_.-]{1,100}$` and are not `.` or `..`, on the server and again on the
    computer. Names GitHub lists that do not fit are left out.
  - **The clone line, run by the person:** `git clone 'https://github.com/<owner>/<repo>.git' .`, shown on the pane
    while the folder is empty, with Copy. No token in the address. Single quotes keep it one word in bash, zsh, fish and
    PowerShell alike. An AI run in the empty folder is not typed.
  - **Received code (decision 12) in GitHub mode:** the app reads the folder's resolved commit id from `.git` files
    (HEAD, the loose ref, packed-refs, a worktree's gitdir); no git program runs for it. Any change of the id since the
    app last looked, and the first look at a folder that holds commits, set the folder's flag (on disk). Authors are
    never trusted. One exception: a run whose line is only plain `git add|commit|status|diff|log|show` makes the
    folder's own commit; when its tab is back at its prompt, a new loose commit whose one parent is the commit before
    the run (checked against the object's own hash) is taken as seen. While the flag is set the next run a rule would
    allow is asked, no Always on any question, and the line names hooks such as husky. It clears after a run the person
    answered by a click.
  - **A line that brings in commits and then runs something** (`git pull && npm run build`, a checkout, merge, reset,
    stash pop, ... followed by any part that is not a git read) never runs on a rule in a GitHub-mode folder and gets no
    Always, even when exact rules cover each part.
  - **What people see:** two choices on the pane's existing question bar (no new card), then the person's repositories
    as a list and "Use this repository". Not connected: one line and Connect GitHub (Settings › Connectors › GitHub).
    No repository visible to the app: one line and Choose on GitHub. The pane says "Uses GitHub: owner/repo" only on
    the pane of the person who set it; others see "This folder stays in step through GitHub". No Version history for
    the folder in Files (`syncFolders` leaves GitHub-mode projects out).
- **Left out:** changing a project's repository or going back to Trina's sync (no route; when one is added, each
  computer must confirm the new repository before the folder is trusted: today a different repository than the one
  this computer knew sets the flag). "Export a Trina project to GitHub". Holding pulled code while a process runs (PR
  2's C2) has no equivalent: git writes the files, not the app.
