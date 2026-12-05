# Folder sync PR 4: a project folder can use a GitHub repository instead of Trina's sync

- Date (UTC): 2026-12-05 10:10
- Branch: `feat/folder-sync-github`, stacked on `feat/folder-sync-desktop` (#1028)
- Status: done
- Where: server (sync, integrations), desktop (terminal pane), shared API. Why: owner decision 13 of the folder sync
  plan ([20261202-0756-terminal-project-git.md](https://github.com/trina-app/trina-ax/blob/plan/terminal-project-git/docs/AGENTS/plan/20261202-0756-terminal-project-git.md),
  "Later": GitHub mode, with the fixes it needs before it ships). Code owner: pras. Product owner: Dion.
- Version impact: minor: new API routes, a migration and a new choice in the desktop app's terminal pane.

## Goal

Developers already keep code in GitHub. When a project chat's folder is first kept in step, the person who links it
picks **Keep in step with the team** (Trina's sync, PR 2) or **Connect a GitHub repository**. In GitHub mode GitHub is
the sync: Trina never sends or receives that folder, the folder has no Version history in Files, and the AI uses real
git in the terminal under #918's rules.

## Scope

In:
- **Mode per project on the server.** Table `sync_github` (migration 706 (705 is taken by #1092)): one row per project, `owner/repo`, who linked
  it. Set by the first editor who links; every later computer follows it. Why not `sync_roots.mode = 'github'`: 704's
  `CHECK (mode IN ('trina'))` can only change by rebuilding `sync_roots`, and dropping it inside the migration
  transaction (foreign keys on) would cascade-delete `sync_pending`, `sync_journal` and `sync_idmap`. A project with a
  `sync_github` row is refused by `POST /api/sync/link` (`github_mode`); a project with a `sync_roots` row cannot be set
  to GitHub (`mode_set`). Both checks run with no await between check and insert.
- **Routes** (`shared/src/api/sync-github.ts`, `server/src/routes/sync-github.ts`, logic `server/src/sync/github.ts`):
  - `GET /api/sync/mode?chatId=`: `none | trina | github`, the repo (to everyone who can see the chat's project:
    they need it for the clone line), `mine` (the linker), `canChoose` (none and the person can change the folder).
  - `GET /api/sync/github/repos?chatId=`: the repositories the requester's **own personal** GitHub connection reaches
    (GitHub's `GET /user/installations` and `GET /user/installations/{id}/repositories`, at api.github.com only). Never
    a team connection, never another person's. No personal connection: `not_connected`.
  - `POST /api/sync/github {chatId, owner, repo}`: set the mode. `owner` and `repo` must match `^[A-Za-z0-9_.-]+$`
    (not `.` or `..`) and be in the requester's own list. Editors only, no guests. Rate limited, audited.
- **Desktop** (kept apart from #1028's files where it can be: `desktop/src/main/sync/github.ts`,
  `desktop/src/common/github-mode.ts`; small hooks in `terminal.ts`, the pane UI, i18n):
  - Before the first Trina link of a folder the app asks the server's mode. `none` and the person may choose: the
    existing question bar asks "How should this folder stay in step?" with the two choices. GitHub: the same bar shows
    the person's repositories as a list and **Use this repository**. Not connected: one plain line and **Connect
    GitHub** (opens Settings › Connectors › GitHub).
  - GitHub mode: Trina's sync is never called for that folder. The pane says "Uses GitHub: owner/repo" only on the
    linker's pane; others see "This folder stays in step through GitHub".
  - Empty folder: the pane shows `git clone 'https://github.com/<owner>/<repo>.git' .` with Copy. The person runs it in
    their own tab. Single quotes work the same in bash, zsh, fish and PowerShell; owner and repo are checked again on
    the computer; no token in the address (GitHub's token stays on the server). An AI run in the empty folder is not
    typed; the AI is told the person clones first.
  - **Decision 12 in GitHub mode** (the plan's two fixes): the app reads the folder's resolved commit id from `.git`
    files (HEAD, loose refs, packed-refs; no git program runs). Any change of it since the app last saw it, and the
    first sight of a clone, sets the folder's received-code flag (on disk). Only exception: a change that happened during
    an app run whose every part is a plain `git add|commit|status|diff|log|show` (the AI's own commit). While set, the
    next run a rule would allow is asked once, no Always on any question; the line says new commits arrived and their
    code and hooks (husky, lint-staged) may run. It clears after a run the person answered by a click.
  - **A line that pulls and then runs** (`git pull && npm run build`): in a GitHub-mode folder never gets Always and
    never runs on a rule, even with exact rules: asked, no Always.
- `docs/CONNECTIONS.md` (GitHub row: the folder link uses the person's own connection), `docs/ASKS.md`
  (`desktop.sync.mode`, `desktop.sync.github`), `changes/folder-sync-github.md`, decision file.
- Tests: unit (clone line quoting, HEAD reading with packed refs and symbolic refs, pull-then-run, flag rules) and
  security (IDOR on another project's chat, a team-scope or another person's GitHub connection never used, bad
  owner/repo, guest and reader refused, link refused in GitHub mode).

Out (listed):
- Changing a project's repository or going back to Trina's sync (no route; when one is added, each computer must
  confirm the new repository again before the folder is trusted).
- "Export a Trina project to GitHub".
- Holding pulled code while a process runs (PR 2's C2) has no equivalent: git writes the files, not the app.

## Steps

1. Plan (this commit).
2. Migration 706, shared API, server service + routes, link refusal, history filter.
3. GitHub repo listing in `server/src/integrations/github/app.ts` + `Integrations.githubReposOf(viewer)`.
4. Desktop: mode check, the two questions, GitHub-mode pane line and clone line, HEAD flag, pull-then-run.
5. i18n (en source + ko, ja, zh, es, id as the desktop file has), docs, changes, decision.
6. Tests, typecheck, check:prepush; screenshots 1440/390, light/dark, ko/en.

## Decisions

- New: `docs/decisions/20261205-folder-sync-github.md`.

## Result

Built as planned. Where the choice sits: #1028 has no link sheet (the folder button opens the system folder picker,
and Trina's link happens at the first terminal run's sync), so the two choices are one question on the pane's existing
bar at that moment, before the first link; no new card. A reader never decides (the first Trina link of a project
also needs edit access now). `not_connected` on POST is a 409 (a precondition, not a permission). Tests:
`tests/unit/b-sync-github.test.ts` (routes, IDOR, other person's and team connection, bad names, link refusal),
`tests/unit/e-folder-sync-github.test.ts` (clone line in bash/zsh, pull-then-run, commit-only, .git reading, flag),
`tests/security/lib/p4-cases.ts` (matrix cases for the three routes).

## Review fixes (round 1)

The owner's UX call and the security review of #1093; the decision file is updated to match.

- **No mode question.** Trina's sync is the default; the `sync-mode` card and `github.modeNote` are gone. An editor
  sees one quiet line at the end of the synced line ("Developers can use a GitHub repository instead") that opens the
  repository step. Switching a project Trina's sync keeps: one line on the bar says it stops for everyone, and the
  request carries `replaceTrina` (the server keeps no list of computers, so "while no other computer is linked" cannot
  be checked; the audit log is pruned). Admin reset: `DELETE /api/admin/sync/github/:projectId`, audited; Trina's sync
  comes back as it was (its rows stay, dormant).
- **Reader first link:** needs edit access to the project folder, also through a subfolder; the reader's pane says an
  editor links first.
- **H1:** any line with a moving git/hub/gh part anywhere sets the flag (start and idle), HEAD moved or not;
  submodule HEADs are watched. **M5:** reftable and other unreadable repositories are 'unknown', flagged at every look.
  **M6:** git's global options and their values are skipped; `gh pr checkout`, `gh repo sync|clone`, `hub` count;
  a pull inside a script is a known limit (decision). **L11:** the own commit needs HEAD's last reflog entry to be a
  `commit:` from the commit before to it within the run. **L12:** only the linker and admins get `owner/repo`; others
  are told whom to ask (no clone line).
- The flag clears only on Run for a run a rule would allow, in the flagged folder (the same rule #1028 uses).
