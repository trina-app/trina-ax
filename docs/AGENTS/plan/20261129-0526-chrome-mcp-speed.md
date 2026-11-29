# Trina in Chrome over MCP: no fixed delays, actions wait for the page, a session between calls holds no window

- Date (UTC): 2026-11-29 05:26
- Branch: `perf/chrome-mcp-speed`
- Status: in progress
- Where: chrome-extension/src (runs, tabs, tools), server/src/connectors/remote-mcp/browser.ts. Why: after #779 the
  30-task Online-Mind2Web benchmark (same model and judges) gave Trina in Chrome 21/30 but the slowest median, 80 s
  (Aside 70 s, Playwright MCP 59 s; docs/REPOSITORY-RULES.md).
- Version impact: patch for the server (faster, same tools), minor for the extension (0.4.1 → 0.5.0: eight task
  windows, actions wait for the page, wait ends early)

## Goal

Make Trina in Chrome the fastest of the four browser tools in the benchmark and at least as successful as Aside.

Measured on the 30 runs of 2026-11-29 (Claude Code timestamps, tool call to result): of 2829 s, the browser took
2170 s. Explicit `wait` steps the AI added after clicks were 816 s, "profile busy" waits 410 s (a finished Claude Code
session held a window and a run for 60 s; the extension kept 4). Locally every tool call had a floor of ~160 ms (a
fixed 150 ms sleep after every call, reads included), a scroll 415 ms, a screenshot two round trips.

## Steps

1. Runs (extension): 8 task windows; a run with no call running holds no slot. A new run takes a finished run's
   window first, else the one idle longest, and waits (45 s) only while every window has a call running. A run whose
   window went is told so on its next call ("open the page again with navigate").
2. Runs (server): `RUNS_PER_CONNECTION` (now 6) counts runs of the connection with a call running, not runs used in
   the last minute: sessions one after another never fill it.
3. Settling (extension): no fixed sleep after reads. After an action (click, keys, typing, form value, scroll): a load
   it started (to DOMContentLoaded), then until the page asks for nothing (requests younger than 3 s) and its DOM did
   not change for 250 ms, 1.5 s at most. navigate: DOMContentLoaded and the same quiet (2.5 s at most) or the load
   event, whichever comes first. The result says the new address when the page moved.
4. `wait` ends early once the page has loaded and not changed for a second (not on a bot check page).
5. Bot check pages ("Just a moment..."): navigate and actions wait up to 25 s for the site to let the browser through
   and say what happened.
6. MCP tool descriptions (computer, browser_batch, navigate, form_input) say the above, so the app adds no wait or
   screenshot step to see that a page loaded.
7. Benchmark environment: the Trina lane's Chromium had `navigator.webdriver = true` (started by Playwright); a
   person's own Chrome never has it, and with it Cloudflare kept BoardGameGeek and Fandom on their check page. The lane
   starts without the automation switch (`--disable-blink-features=AutomationControlled`, no `--enable-automation`),
   as Playwright MCP's own lane does; said on the results page.
8. Tests; re-run the 30 tasks after the merge (same model, judges, throwaway profiles); update the results page.

## Decisions

docs/decisions/20261129-chrome-mcp-speed.md (changes the run rules of docs/decisions/20261129-chrome-bench-root-causes.md).

## Risks

- A run between two calls can lose its window to a new run when all 8 are taken: only the one idle longest, and it is
  told; it costs that session one navigate.
- Settling waits up to 1.5 s on pages that never stop changing (tickers, ads): bounded, and it replaces the AI's own
  2–3 s waits.
- Key guard unchanged: pictures are still checked before and after (two cheap reads now that reads have no sleep).
- An older extension with a newer server: the descriptions promise settling it does not do; the store updates it.

## Tests

`bun run typecheck`, `bun run check:prepush`, unit tests (chrome-ext-stop, remote-mcp-browser, chrome-ext-*), e2e with
the real extension: tests/e2e/chrome-speed.test.ts (new), chrome-bench-fixes, chrome-extension.

## Result

(filled in at the end)
