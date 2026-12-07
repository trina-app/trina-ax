# The app browser gives up on a page that does not open, and so does the AI

- Date (UTC): 2026-12-07 02:34
- Branch: `fix/app-browser-open-timeout`
- Status: done
- Where: desktop/src/main/pane, desktop/src/ui, shared/src/desktop-bridge.ts, server/src/chat. Why: the owner's report
  (0.41/0.42 desktop app): "페이지를 못 열었으면 좀 있다 포기를 해야하는데 포기를 안하고 계속 저러고 있네"
- Version impact: patch: a bug fix (bounded waits and a clearer result), no new feature and no contract break

## Goal

A page that never opens (the site never answers, or a part of it keeps loading forever) no longer leaves the browser
panel on "페이지를 여는 중…" for ever and the answer running on. The open step ends within about 30 s with a clear
result, the panel shows that the page did not open, and after the same page fails twice the AI stops and tells the
person what failed and what they can do (open it themselves, try later), as Claude in Chrome / Claude Code do.

## Root cause

- `pane.ts load()` awaits Electron's `loadURL`, which settles only on `did-finish-load` or `did-fail-load`. A server
  that accepts the connection and never answers (or a page whose last request never ends) settles neither, so
  navigate / preview_start waited until the call's deadline (the server's relay timeout, 4 minutes), and the step
  then failed with only "browser tool navigate timed out".
- Nothing stopped the load at that point: the tab kept loading, never committed, was never drawn, and the panel's
  stage showed the loading line for ever.
- Every browser call pauses the 15-minute stall guard (turn.ts ownCallStarted), and each failed call is a sign of life,
  so an AI that keeps retrying a page that never opens is never ended by it. Nothing told the AI to stop.

## Scope

In:
1. Desktop: `load()` is bounded (30 s). It returns when the page finished loading, shortly after DOMContentLoaded, or at
   the bound. At the bound a page that committed returns with a "still loading" note (what is there can be read); a
   page that never committed is stopped (`wc.stop()`) and the call fails with a clear error. Stop (the call's abort)
   stops a load that has not committed, too.
2. Desktop: the tab remembers that its page did not open (`DesktopPaneTab.failed`); the panel shows that in place of
   the loading line ("페이지를 열지 못했어요 …"), in all six languages. A screenshot of such a tab fails with words instead
   of drawing a blank tab over that message.
3. Desktop: CDP commands and page captures have a bound of their own (a hung renderer can no longer hold a call until
   the server's deadline).
4. Server: per answer, a page (its host) whose open failed twice gets a note on the second failure: stop and tell the
   user; a third open of it in that answer is refused without running. Several browser failures in a row get the same
   kind of note. A prompt line says the same for the app browser and the person's Chrome.

Out: the Chrome extension's own navigate wait (its own release train); the stall guard's length (it is not the right
tool here: the browser calls are live, not silent).

## Steps

1. Plan (this file), decision file, `changes/app-browser-open-timeout.md`.
2. Desktop load bound, failed state, UI line + i18n, CDP/capture bounds.
3. Server give-up tracking in chat/tools.ts browserTool + prompt rule.
4. Tests: unit (server, fake engine: same page fails twice -> note, third refused), desktop e2e with a local page that
   never answers and one that never finishes loading.

## Decisions

docs/decisions/20261207-app-browser-open-timeout.md (open bound, give-up rule).

## Risks

- A slow but working site (> 30 s before the first byte) now fails; the person can open it themselves. Chrome's own
  connect timeouts are similar.
- The engine prompt changes for desktop and Chrome turns (engine-prompt-pin pins web turns; checked).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, b-browser and the browser unit tests, the desktop
e2e for the pane, `engine-prompt-pin`, `check:prepush`.

## Result

Built as planned. The real page (www.ecredible.co.kr/athn/login.do, public page only, nothing typed) on the desktop dev
build: the page commits, DOMContentLoaded never comes, and navigate returns at 30.1 s with the partial page readable and
no loading line. Automated: desktop/e2e/pane-open-timeout.spec.ts (a local page that never answers, one whose body never
ends), tests/unit/browser-give-up.test.ts (fake engine). PR: see the pull request that links this plan.
