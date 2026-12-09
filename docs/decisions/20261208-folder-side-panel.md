# The folder panel is a column docked on the right of the window, as T3 Code's side panel; the chat gets narrower

- Date: 2026-12-08
- Status: accepted (its "place" and "look" rules: superseded by [20261209-folder-panel-floating](20261209-folder-panel-floating.md))
- Supersedes: none (changes where "Rule, the folder panel" of
  [20261206-terminal-pane-removed](20261206-terminal-pane-removed.md) puts the panel; its contents stay)
- Branch: feat/folder-side-panel (plan: [docs/AGENTS/plan/20261208-1348-folder-side-panel.md](../AGENTS/plan/20261208-1348-folder-side-panel.md))

- **Ask:** the chat's folder chip opened the app's folder panel as a card floating over the top right of the chat,
  covering the assistant's answer. The owner: "dari pada right sidebar aneh mending samain kaya t3" (rather than an odd
  right sidebar, make it like T3 Code's).
- **Rule, the place:** the panel is the app's own view (never the team page: the page still never reads a local path),
  in a column on the right of the window, full height, 304 px (a 280 px card with 12 px around it, as T3 Code's thread
  details card). The team page's view gets narrower by that width (as with the browser pane), so the panel never covers
  the chat. The run card goes over the page's narrower column. Below a 980 px wide column (T3 Code's breakpoint; the
  window's minimum is 900) the panel is a sheet from the right over a scrim; a click on the scrim, Escape or ✕ closes
  it. The chip toggles it and shows it is open. Open or closed is kept for the window while it lives; on a page that is
  not a chat the panel waits hidden and comes back with the next chat. It no longer closes when the keyboard leaves it
  (only the sheet does).
- **Rule, two views:** the panel has its own view (`folder-panel.html`), so a run's question shows on the card while the
  panel is open. Only the card's view answers a run; the panel's buttons are taken from either view.
- **Rule, the look:** T3 Code's thread details card (MIT, read from its source at commit 29426f3f; notice in NOTICE),
  in the app's own tokens and icons, no T3 names or logos: a 16 px round card, sections of 8 px padding split by
  hairlines, 11 px muted headings, 32 px rows of icon, label and muted meta on the right, 13 px text, a faint hover.
- **Rule, the sections:** This computer (the computer's plain name, never its hostname; the folder's name and its path
  with `~`, cut in the middle; Change, Unlink, Open in Finder / Explorer / Files; the folder sync's line; the first
  link's question as a compact notice with the same choices and effects); Git; Claude Code sessions; Running.
- **Rule, Git:** shown only when the linked folder is in a git repository. The desktop app reads the branch, ahead and
  behind its upstream and the changed files (how many, and the first 8 with M, A, D, R, U or ??) with `git rev-parse
  --show-toplevel` and `git status --porcelain=v2 --branch -z`: read-only, `GIT_OPTIONAL_LOCKS=0`, no prompts, 2 s for
  both, and `git diff HEAD --shortstat` for the Changes row (+N −N; untracked files are listed, not counted). Never
  in the home folder, a folder above it, the app data, or a repository whose top is one of those. Read when
  the panel opens, when the folder changes and when one of the chat's runs ends.
- **Rule, the folder is not trusted (review of #1269):** git is run by its absolute path, found in PATH's absolute entries
  only, never the working folder (Windows runs a `git.exe` there first), the linked folder or its repository. The app's
  `GIT_*` variables are taken out; `GIT_OPTIONAL_LOCKS=0`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_NO_LAZY_FETCH=1`, no prompts.
  Every command gets `core.fsmonitor=false`, `core.untrackedCache=false`, an empty `diff.external` and credential
  helper, `protocol.allow=never`; diff runs with `--no-ext-diff --no-textconv`, both ignore submodules. A repository
  whose own config (local, worktree) names a filter program, a diff command or textconv, or includes other config, is
  not read. The Mac's command line tools are checked again after a minute.
- **Rule, the moment:** the panel's buttons (Open in Finder too) count a second after it was placed, moved, or showed
  another chat.
- **Rule, Open in Finder:** opens the chat's linked folder as the app knows it; the page cannot name a path.
- **Why:** a side panel that pushes the chat aside reads as part of the window (T3 Code, Claude Code desktop); a card
  over the answer hid what the person was reading. Git status is what a person checks after the AI changed files.
- **Left out:** dragging the panel's width; keeping open or closed across restarts; Open in VS Code.
- **Tests:** `tests/unit/e-git-summary.test.ts`, `tests/unit/e-run-card.test.ts` (sidePanelLayout),
  `desktop/e2e/folder-side-panel.spec.ts`, `desktop/e2e/terminal.spec.ts`, `desktop/e2e/terminal-ai.spec.ts`,
  `desktop/e2e/folder-sync.spec.ts`, `web/test/unit/folder-chip-open.test.tsx`.
- **Version impact:** minor, a visible change of an existing panel and a new section; no protocol break (an optional
  chip field).
