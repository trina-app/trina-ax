# Chrome extension: one welcome tab after a store install the app did not link

- Date (UTC): 2026-12-06 05:01
- Branch: `feat/chrome-welcome-tab`
- Status: done
- Where: chrome-extension/. Why: the first screen after an install lives in the extension (see docs/REPOSITORY-RULES.md)
- Version impact: patch (extension only: one tab on first install, no new permission, no protocol change)

## Goal

Someone who adds "Trina AX in Chrome" straight from the Web Store (not from the desktop app's "설치", so the app does
not link it) sees nothing: the two ways to use it ("Use with Claude Code or Codex", "Connect to your Trina AX team")
show only after they find the toolbar icon. Non-developers get stuck. The owner approved: open one tab, once, with the
choice and one big recommendation.

## Scope

In:
- On `onInstalled` with reason `install` only (never an update): the app-led link is tried first
  (`armAutoPair` → `appLink`). Linked: only the existing "Connected" tab. Not linked: one tab with the choice.
- If the app links it later (the 30-minute retry), the same tab turns into "Connected" (never two tabs).
- One big recommendation from what is on this computer: the desktop app's helper (`com.mycel.chrome_host`) answers →
  "Connect to your Trina AX team"; only the Claude Code/Codex connector (`chrome_local`) → "Use with Claude Code or
  Codex"; neither → "Do you have a Trina AX team?" with the Claude Code path as the big button and "I have a team invite
  or address" as the small link. The other option is always a small link.
- "Not now" closes the tab; it never opens again (a flag in the extension's storage).
- The tab is the popup page in a tab (`popup.html?in=tab&pick=…`), not a new page; plain words in all 6 languages.

Out: detecting Claude Code or Codex themselves without a helper (an extension cannot look at installed programs);
any Web Store or release change.

## Steps

1. `chrome-extension/src/welcome.ts`: pure `welcomePick`, the URL, the pick parser, the once flag key.
2. A quiet native probe for the app's helper (same as `probeHelper` for the connector: Chrome starts it, nothing sent).
3. worker.ts: install → appLink → else openWelcome (once); appLink reuses the welcome tab for "Connected".
4. popup.ts / popup.css: the welcome screen in a tab; messages.ts: new words in en, ko, ja, zh_CN, es, id.
5. Unit tests (decision, once, no double tab, words); `chrome:bump patch`; `changes/chrome-welcome-tab.md`.
6. Real runs: Mac (Chromium for Testing, temp profile), Windows QA PC, Linux runner with Xvfb; screenshots per case.

## Decisions

none new (extends docs/decisions/20261205-chrome-install-connects-itself.md: the tab shown when the app does not link).

## Risks

A tab nobody asked for: once only, install only, never on update, and only when nothing linked. No new permission.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-*.test.ts`, the new
`tests/unit/chrome-welcome-tab.test.ts`, and the real click path on Mac, Windows and Linux.

## Result

Built as planned: `welcome.ts` (pure pick, address, once rule), `welcome-tab.ts` (open once; "Connected" waits for a
tab being opened and takes it), a quiet native probe in `app-hello.ts`, the screen in `popup.ts` (`?in=tab`), words
in six languages, `docs/CONNECTIONS.md` rows. Extension 0.12.12.

Added after the independent review: a welcome tab left for another page is never overwritten by "Connected" (its id
is dropped on `pagehide`); a failed first link attempt still opens the tab; Korean wording; an e2e case where the
app links after the tab opened (the same tab turns into "Connected").

Real runs, each a throwaway user data folder and an unpacked build with the fixed dev key (the store's private key is
not in the repo; the helpers' manifests list the dev id): Mac (Chromium for Testing, `tests/e2e/chrome-welcome-tab.test.ts`,
6/6), Linux (GitHub runner, Xvfb, same test, 6/6), Windows QA PC (Chrome for Testing,
`tests/e2e/chrome-welcome-tab-windows.ts`, all passed; the real Chrome keys kept and put back, checked).
