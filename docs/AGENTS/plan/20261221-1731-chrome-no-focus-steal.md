# Chrome extension: AI work never takes the person's focus

- Date (UTC): 2026-12-21 17:31
- Branch: `fix/chrome-no-focus-steal`
- Status: in progress
- Where: `chrome-extension/src/` (runs, tabs, tools, link). Why: window and tab handling of the extension's runs (see
  docs/REPOSITORY-RULES.md).
- Version impact: extension **patch** (0.20.1 is not shipped, so `chrome:bump patch` makes 0.20.2 and drops the 0.20.1
  protocol file): a fix, no new screen or permission. App: none.

## Goal

The owner (2026-12-22, macOS): "가끔 창을 열면 바로 거기로 가버리는 케이스가 생기던데" — sometimes, when Trina opens a
window, the screen jumps to it. By design AI work happens in a background window (or, from the side panel, in the
person's own tab) and never takes focus. Only the asks that need the person (the site/approval tab, once a minute; the
Claude Code/Codex ask popup; the history ask popup; pairing) bring something to the front.

## Scope

In:
- Find every path where an AI call can move focus: the run's own window raised over the person's, a new popup window
  a page opens from the run's tab, the person's window switching tab, Chrome raised over another app.
- Reproduce on this Mac with the built extension in Playwright's Chromium (headed, throwaway profile, test pages only)
  and measure the focused window before and after each step (`chrome.windows.getLastFocused`, the person's page
  `document.hasFocus()`, the frontmost macOS app via `osascript`).
- Fix at the root: one place that opens a window for AI work and puts the person's focus back if Chrome raised it
  anyway; the same for popup windows a run's page opens. Same code on Windows and Linux.
- Keep the intended asks and check they follow the once-a-minute rule.

Out: changing what the asks look like; the desktop app.

## Steps

1. Probe: a script that loads `chrome-extension/dist` headed and runs each suspect path, logging focus before/after.
2. Fix in the extension (a small focus guard module used by `runs.ts` and the popup-window listener).
3. Unit tests for the guard (fake `chrome.windows`), the existing `tests/unit/chrome-ext-*.test.ts`.
4. Re-run the probe on the fixed build; `changes/chrome-no-focus-steal.md`; `bun run chrome:bump patch`.
5. `bun run typecheck`, `bun run check:prepush`, extension tests; PR into dev.

## Decisions

None new: this restores [20261128-trina-in-chrome](../../decisions/20261128-trina-in-chrome.md) "a background window,
never focused".

## Risks

- Moving focus back must never fight the person: only when the window that took focus is one Chrome opened for AI work
  within a short time, and only back to the window that had it.
- Windows/Linux: the same Chrome APIs; no platform branches.

## Tests

`bun run typecheck`, `bun test tests/unit/chrome-ext-*.test.ts`, `bun run check:prepush`, the headed probe before and
after.

## Result

(filled in at the end)
