# Chrome: the AI's tabs and the wake window say "[Trina|<profile>]" in their title

- Date (UTC): 2026-12-09 08:06
- Branch: `feat/chrome-trina-title-prefix`
- Status: done
- Where: chrome-extension/src (a new `title-mark.ts`, hooks in tools.ts, tabs.ts, runs.ts, calls.ts, pair.ts,
  history-filter.ts, panel-worker.ts, worker.ts, messages.ts). Why: only the extension changes; the server and the AI
  never see the mark (docs/REPOSITORY-RULES.md)
- Version impact: extension minor, 0.14.1 -> 0.15.0 (a new visible feature: the tab and window titles). App none

## Goal

On a Mac, Chrome's Window menu lists every window by its active tab's title. The owner wants the windows and tabs the
AI uses to be easy to spot there. Format (owner's choice): `[Trina|<profile name>] <original title>`, for example
`[Trina|treesoop] 나무숲 회신 | Notion`. The window the desktop app opens to wake a closed profile
(`pair.html#wake`) gets the same mark and a short line instead of the long "Trina AX에서 이 프로필을 열었어요".

## Scope

In:
- The mark: `[<brand>|<name>] `. `<brand>` is the first word of `PRODUCT.shortName` ("Trina"; the product name is
  written only in shared/src/product.ts, so it is derived, not a literal). `<name>` is the name this browser profile
  has: the team link's label when linked, else the standalone (Claude Code / Codex) name the person gave it, else the
  profile's own name from the helper (not a browser-made name such as "Person 1"), else its Google account, else
  nothing: `[Trina] `. At most 30 characters; `[`, `]`, `|` in a name become `(`, `)`, `/`.
- The only profile (owner, 2026-12-09): when the person has one browser profile linked (team and local combined), the
  name tells them nothing, so the mark is just `[Trina] `. What the extension can know: the helper's count of this
  computer's browser profiles (`local.profiles`: total, and those connected to the AI apps). One profile on this
  computer, or no team link and no other profile connected: `[Trina] `. The team's list of links is not reachable with
  the link token, so a team-linked profile on a computer with more profiles keeps its name; without the helper (count
  unknown) the name stays too.
- Every tab of a run's group (team runs and standalone runs both go through runs.ts) that the AI acts on carries the
  mark. The debugger is already attached for each call; the mark is set by a tiny script in an isolated world
  (Page.createIsolatedWorld + Runtime.evaluate, already in the allowed CDP list): `document.title = mark + title`,
  kept by a MutationObserver on `<head>` (Gmail and Notion rewrite their title), idempotent (any older mark is
  stripped first, so never `[Trina|x] [Trina|x]`). Set on each call's tab, and again on each new document of an
  attached tab (DOMContentLoaded). A page that fights back (more than 20 rewrites in 2 s) is left alone. Non-web pages
  (about:blank, chrome://, the Web Store, PDFs) are skipped.
- Old copies stop: each install sends a DOM event with a random name kept in the extension's storage; observers in
  other worlds (a debugger that detached and attached again makes a new world) stop on it. The page cannot see this
  event unless it guessed the name.
- Restore: a run in its own background window needs none (the window closes with the run). A panel run (the person's
  own window) restores its tabs' real title when it ends (its group goes); the mark there also ends by itself 11 minutes
  after the tab's last call (RUN_IDLE_MS + 1 min), because a tab whose debugger already let go cannot be reached. A tab
  dragged out of its run's group is restored when its debugger is still on.
- The AI and the server never get the mark: `tabInfo` strips it, every tool result's text is stripped once more in
  `toResult` (javascript_tool's `document.title`, too), and history search, recently closed tabs and the side panel's
  "This page" strip it.
- The wake window: `document.title = mark + "Kept open for the AI"` (six languages, new key `wakeTab`); the worker's
  status gives the mark.

Out: naming windows (no extension API), Chrome's own Profiles section of the menu, tabs of a run the AI never acted
on (a link it opened that it never used: no debugger there).

## Steps

1. `title-mark.ts`: brand, name, mark, strip (pure, unit-tested) and the page script; `markTab` over CDP.
2. Hooks: tools.ts `use()`, tabs.ts DOMContentLoaded and group-leave, runs.ts panel-run end, calls.ts `toResult`,
   history-filter, panel-worker, worker (name source, status field), pair.ts wake page, messages.ts `wakeTab`.
3. Unit tests: names and fallbacks, no stacking, strip in a tool result and history.
4. e2e (real Chromium, throwaway profile): a run's tab on a page that rewrites its title on a timer keeps the mark,
   the AI's title has none, a panel-style restore brings the real title back. Screenshots.
5. `bun run chrome:bump minor`, changes/chrome-title-mark.md, check:prepush.

## Decisions

none new. It touches docs/decisions/20261129-chrome-extension-fingerprint.md ("adds as little as it can to what a site
sees"): the page can read its own title and see the mark. The owner asked for it; a site that reads its own title
rarely cares, and the mark never goes to a site in a request.

## Risks

- History: Chrome's history records the title a page had during a visit, so visits made during a run are stored with
  the mark. Accepted (history search strips it for the AI).
- A site that rebuilds its title from `document.title` ("(1) " + title) keeps working: the mark is stripped wherever it
  sits and put back in front once.
- A panel run whose debugger already let go keeps the mark on its tabs for up to 11 minutes after its last call.
- No new permission.

## Tests

`bun run typecheck`, `bun test tests/unit/chrome-ext-*.test.ts`, the new e2e, `bun run check:prepush`.

## Result

Built as planned in `chrome-extension/src/title-mark.ts` with the hooks listed. Differences from the first sketch:
- No `chrome.scripting` (the extension has no `scripting` permission and no host access to every site; adding them
  would add an install warning). The mark uses the debugger session each call already holds (isolated world), so no new
  permission.
- Background-window runs keep the mark for the document's life (their window closes with the run); only panel runs
  restore and lease, because their tabs stay the person's.
- Old observers stop on a random DOM event, since a debugger that detaches and attaches again makes a new isolated
  world.
- The only-profile rule (owner, same day) uses the helper's profile count; the team's link count is not reachable.
- e2e `tests/e2e/chrome-title-mark.test.ts` (real Chromium): mark kept through 5 title rewrites a second, once; after
  navigation; after the debugger's idle let-go and the next call; the AI's read_page title has none; out of the group
  the real title is back. `TITLE_MARK_SHOTS=<folder>` runs it headed and takes screenshots.
