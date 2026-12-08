# The folder panel becomes a docked right side panel, as in T3 Code

- Date (UTC): 2026-12-08 13:48
- Branch: `feat/folder-side-panel`
- Status: done
- Where: desktop (the app's own folder panel view, its place in the window, a git summary), web (the folder chip shows
  the panel is open), shared (one optional chip field). Why: the panel floated over the chat's text and hid it; the
  owner asked for a docked side panel like T3 Code's (see docs/REPOSITORY-RULES.md)
- Version impact: minor, a visible change of how an existing panel is placed and a new Git section; no protocol break
  (an optional chip field; the bridge version stays)

## Goal

Clicking the chat's folder chip opened the app's folder panel as a 380 px card floating over the top right of the chat,
over the assistant's answer. The owner: "dari pada right sidebar aneh mending samain kaya t3". The panel becomes a
column docked on the right of the window, full height, and the team page's view gets narrower by its width, so nothing
of the chat is covered. Its sections, top to bottom: This computer (the computer, the folder, Change, Unlink, Open in
Finder, the folder sync's line and its first-link question as a compact notice), Git (branch, changed files), Claude
Code sessions, Running.

## Scope

In:

1. Desktop, a second view for the panel (`folder-panel.html`, the same script as the run card in its panel mode), so the
   run card above the composer and the panel can show at the same time. The run card's view draws only questions; the
   panel's view draws only the panel.
2. Desktop, `layout()`: with the panel open and a chat shown (or the app menu's "every chat" panel), a window column at
   least 900 px wide gives the panel 320 px on its right and the team page the rest (as the browser pane already does);
   narrower, the panel's view covers the column and draws a scrim with the panel as a sheet from the right (a click on
   the scrim, Escape or ✕ closes it). The run card is placed in the page's (narrower) column. Open or closed is kept per
   window while it lives; the panel hides on pages that are not a chat and comes back with the next chat.
3. Desktop, the panel's buttons answer only from the panel's view or the card's (`fromPanel`), a run's answers only from
   the card's (`fromCard`), as before.
4. Desktop, `main/git-summary.ts`: branch, ahead/behind, changed files (count and the first 8 with their kind) from
   `git rev-parse --show-toplevel` and `git status --porcelain=v2 --branch -z`, 2 s for both, `GIT_OPTIONAL_LOCKS=0`,
   never in the home folder, a folder above it, the app data or a repository whose top is one of those. Read when the
   panel opens, the folder changes and a run ends (the panel shows it once read).
5. Desktop, "Open in Finder" (Explorer, Files) for the linked folder: `shell.openPath` of the app's own linked folder,
   never a path from a page. No "Open in VS Code" (no such code in the app).
6. Web, the chip shows it is pressed while the panel is open (`aria-expanded`, the hover fill), from an optional `open`
   field of the chip.
7. i18n in the app's six languages; docs: decision file, changes file, the panel rule of
   20261206-terminal-pane-removed.md is extended by the new decision.

Out: resizing the panel by dragging; remembering open or closed across restarts; the panel on a phone (the team page
there has no chip); "Open in VS Code".

## Steps

1. This plan; the decision `docs/decisions/20261208-folder-side-panel.md`.
2. `git-summary.ts` and its unit tests (temp repos: branch, changes, untracked, non-repo, refused folders, timeout).
3. The panel view: `folder-panel.html`, terminal.ts panel mode, sections, CSS for the docked column and the sheet.
4. app-window.ts: the second view, its place, the card's column, keys and find bar lists; main.ts IPC split; terminal.ts
   git and computer name in the panel view, the chip's `open`.
5. Web chip; i18n; e2e updates (the panel is in its own view now) and new e2e for docked and narrow; screenshots.

## Decisions

New: [docs/decisions/20261208-folder-side-panel.md](../../decisions/20261208-folder-side-panel.md). Changes the
"folder panel" rule's placement of [20261206-terminal-pane-removed](../../decisions/20261206-terminal-pane-removed.md)
(under the chip → a docked column) and keeps its contents.

## Risks

- Security: the panel stays the app's own view; the team page still never reads a local path. The git summary runs only
  in a folder the person linked, read-only, with a timeout and no optional locks.
- The team page gets narrower: between 900 and about 1100 px it may switch to its narrow layout; the chip stays.
- Two views of one script: an answer to a run must still come only from the card's view.
- No migrations. Six languages. Desktop only.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`; `tests/unit/e-git-summary.test.ts`
(new), `tests/unit/e-run-card.test.ts`, `tests/unit/windows-cadence.test.ts`; `bun run --cwd web test`; desktop e2e
`terminal.spec.ts`, `terminal-ai.spec.ts`, `folder-sync.spec.ts` and a new docked / narrow spec with screenshots.

## Result

Built as planned. Differences: the look follows T3 Code's thread details card (MIT, read from its source; notice in
NOTICE): 304 px (a 280 px card with 12 px around it), the sheet below a 980 px column (its breakpoint); a Changes row
(+N −N from `git diff HEAD --shortstat`) was added to Git. The chip only toggles the panel now (its box no longer places
it). Pictures before and after: `desktop/e2e/folder-side-panel.spec.ts` writes them to `.work/shots/folder-side-panel`.
PR: feat/folder-side-panel into dev.
