# A project folder can use a GitHub repository instead of Trina's sync

- Date: 2026-12-05
- Status: accepted
- Supersedes: none
- Branch: feat/folder-sync-github (PR 4 of the folder sync plan, owner decision 13; plan
  `docs/AGENTS/plan/20261205-1010-folder-sync-github.md`, stacked on #1028)

- **Ask:** developers already keep their code in GitHub. A project's folder can use a GitHub repository instead of
  Trina's sync (docs/decisions/20261202-folder-sync.md). GitHub is then the sync: Trina never sends or receives that
  folder, and the AI uses real git in the terminal under #918's rules.
- **Rule:**
  - **No mode question; Trina's sync is the default** (owner: lean UI, non-developers). An editor sees one quiet line at
    the end of the terminal pane's synced line, "Developers can use a GitHub repository instead" (ko "개발자라면 GitHub
    저장소로 바꿀 수 있어요"), which opens the repository step on the pane's existing bar. No card.
  - **One mode per project, on the server.** `sync_github` (migration 706; 705 is taken by #1092): the project,
    `owner/repo`, who set it, when. Every computer follows it, asked at every run and turn start. A `sync_github` row
    wins: `POST /api/sync/link` refuses the project (`github_mode`) and the Version history leaves it out. A reader never
    decides: the first Trina link of a project needs edit access to the **project folder** (`read_only`), also when the
    link names a subfolder the reader may write. A reader's pane says "An editor of this project links its folder first."
    Not `sync_roots.mode`: 704's `CHECK (mode IN ('trina'))` changes only by rebuilding that table, and dropping it in
    the migration (foreign keys on) would cascade-delete its pending, journal and id-map rows.
  - **Switching from Trina's sync to GitHub** (the simplest safe rule): an editor may switch a project Trina's sync keeps
    already only with a one-line confirmation on the bar, "Trina's sync of this project stops for everyone. Each person
    then gets the code with git." The request carries `replaceTrina: true`, else `mode_set`. Not "while no other computer
    is linked": the server keeps no list of computers (the audit log, the only trace, is pruned by retention). The
    project's `sync_roots` rows and history stay, dormant. Every computer sees GitHub at its next run or turn and stops
    Trina's sync for the folder. Audited (`sync.github`, `replacedTrina`).
  - **Admin reset** `DELETE /api/admin/sync/github/:projectId` (owner and admins; audited as `sync.github.reset` with
    the repository and who set it): the row goes; Trina's sync comes back as it was (dormant rows) or the project has no
    choice yet. Computers forget the folder's GitHub state at their next look. This is also the way to another
    repository: reset, then set again (a new `setAt`, so each computer starts again and flags the folder).
    Since QA 2026-12-06 the owner's and admins' terminal pane offers it on the GitHub line ("Switch back to normal
    sync", `SyncMode.canReset`), asked on the bar first; there is still no web screen for it.
  - **A lapsed sign-in is not a gone repository** (QA 2026-12-06): `SyncMode.gone` only when the linker's own GitHub
    connection lists their repositories without it; when that connection is gone or needs a new sign-in,
    `SyncMode.signedOut` instead, and the pane asks the linker to connect GitHub again. Each refusal of a set
    (`not_connected`, `mode_set`, `other_repo`, `not_reachable`) carries its own sentence in the person's language.
  - **The repository list uses only the requester's own personal GitHub connection** (`Integrations.githubReposOf`):
    scope `personal`, owner = the requester, signed in through the server's GitHub App (one made from a team template
    counts: it is the person's own sign-in). Never a team connection, never another person's, whatever the person may
    use. GitHub's `GET /user/installations` and `GET /user/installations/{id}/repositories`, at api.github.com only (10
    installations, 3 pages each). A picked repository must be in that list. The token never leaves the server.
  - **Who sees the repository's name:** `GET /api/sync/mode` gives `owner/repo` only to the person who set it and to
    admins. Everyone else gets the mode, `setAt` and the setter's name; their pane says "This folder is managed with
    GitHub. Trina doesn't send or get its files, so get them with git yourself. Ask {name} for the repository." (an
    editor of the project when the account is gone). They get no clone line.
  - **Names:** owner and repo match `^[A-Za-z0-9_.-]{1,100}$` and are not `.` or `..`, on the server and again on the
    computer. Names GitHub lists that do not fit are left out.
  - **The clone line, run by the person:** `git clone 'https://github.com/<owner>/<repo>.git' .`, shown on the pane
    while the folder is empty, with Copy (only where the name is shown). No token in the address. Single quotes keep it
    one word in bash, zsh, fish and PowerShell alike. An AI run in the empty folder is not typed.
  - **Received code (decision 12) in GitHub mode:** the app reads the folder's resolved commit id from `.git` files
    (HEAD, the loose ref, packed-refs, a worktree's gitdir) and its submodules' (`.git/modules/*/HEAD`, nested); no git
    program runs for it. The flag is the folder sync's own received-code flag (`desktop/src/main/sync/flags.ts`: one
    file on disk, keyed by the folder's real path, so a run from any chat that reaches the folder is asked) and is set by:
    - any change of either since the app last looked, and the first look at a folder that holds commits;
    - every AI run whose line has a part that brings commits or their files in, anywhere in the line, even when HEAD
      stays: `checkout`/`restore` (with paths or `--source` too), `switch`, `merge` (also `--squash`, `--no-commit`),
      `cherry-pick` (also `-n`), `stash pop|apply|branch`, `apply`, `am`, `reset`, `pull`, `rebase`, `revert`,
      `submodule`, `lfs`, `clone`, `worktree`, `read-tree`, `checkout-index`, `update-ref`, `symbolic-ref`, `bisect`;
      `hub` the same (and `hub sync`, `hub pr checkout`); `gh pr checkout`, `gh repo sync`, `gh repo clone`. git's global
      options and their values are skipped (`-C`, `-c`, `--git-dir`, `--work-tree`, `--namespace`, `--exec-path`,
      `--super-prefix`, `--config-env`, `--list-cmds`, `--attr-source`), and the words of another command are looked at
      too (`sh -c "git pull"`, `xargs git checkout`, a line the rules cannot read). The flag is set when the run starts
      and again once its tab is back at its prompt (`git fetch` alone writes no file and does not count);
    - a repository this cannot read ('unknown': reftable refs (`extensions.refStorage`, a `reftable/` folder, HEAD
      `ref: refs/heads/.invalid`), an odd layout, a link): flagged at **every** look, never compared.
    Authors are never trusted. One exception: a run whose line is only plain `git add|commit|status|diff|log|show` (no
    global option) makes the folder's own commit; when its tab is back at its prompt, a new loose commit whose one
    parent is the commit before the run (checked against the object's own hash), with HEAD's last reflog entry a
    `commit:` from that commit to it, timed within the run, and no submodule moved, is taken as seen. While the flag is
    set the next run a rule would allow is asked, no Always on any question, and the line names git hooks. It clears
    only when the person clicks Run on a run a rule would allow (`decision.kind === 'allow'`), in the flagged folder:
    the same rule and the same code as the folder sync's flag (never while the folder sync holds files for that folder).
  - **A line that brings in commits and then runs something** (`git pull && npm run build`, a checkout, merge, reset,
    stash pop, `gh pr checkout`, ... followed by any part that is not a git read) never runs on a rule in a GitHub-mode
    folder and gets no Always, even when exact rules cover each part.
  - **What people see:** the quiet line for editors; then the person's repositories as a list and "Use this repository"
    on the bar (plus the one-line confirmation when Trina's sync keeps the project). Not connected: one line and
    Connect GitHub (Settings › Connectors › GitHub). No repository visible to the app: one line and Choose on GitHub.
    The pane says "Uses GitHub: owner/repo" to the person who set it and to admins; others see whom to ask. No Version
    history for the folder in Files (`syncFolders` leaves GitHub-mode projects out).
- **Known limits:** a pull inside a script or another program (`npm run update` that runs `git pull`, a git alias, a
  Makefile target) is not seen in the line; it is caught only when HEAD or a submodule's HEAD moves. Runs the person
  types in their own tab are seen the same way (the app reads no keystrokes). A repository without a reflog
  (`core.logAllRefUpdates=false`) never gets the own-commit exception: its commits ask once.
- **Left out:** "Export a Trina project to GitHub". Holding pulled code while a process runs (PR 2's C2) has no
  equivalent: git writes the files, not the app. A web admin screen for the reset (the terminal pane's line is the only
  screen for it).
