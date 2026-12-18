# Side panel: a typed card answer survives the stream; the page in front counts on plain-http sites too

- Date (UTC): 2026-12-18 14:44
- Branch: `fix/panel-card-answer`
- Status: done
- Where: chrome-extension/src (panel.ts, panel-targets.ts). Why: both bugs are in the extension's side panel and its
  worker (see docs/REPOSITORY-RULES.md)
- Version impact: patch (two fixes in the extension; nothing new); extension 0.19.1

## Goal

The real walk of #1538 on qa.trina.app (2026-12-18, extension 0.18.4, real Claude engine) found two problems.

1. **A typed answer was lost (E, 1 of 3).** The person typed "QA Test" into the panel's "어떤 이름으로?" card and pressed
   Answer. The AI got no answer ("질문 카드는 답 없이 닫혔어요"). Root cause: every stream event of the open chat (a
   step, a delta) calls `renderMessages()` (panel.ts 115), whose `fillMessages()` (608-613) empties the list and builds
   every card again with `cardNode()` (316): a new, empty input. Text typed before the event is gone, and the focus
   and an IME composition with it. Answer then reads the empty new input and sends `v || null` (337): a skip.
2. **A site card in every panel run (15 of 15), read-only ones too.** The walk's page was `http://acme.example`.
   `notePanelSend` (panel-targets.ts 37-40) keeps the tab's address from `tab.url`, which Chrome fills only for the
   extension's host permissions (build.ts 64: `https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`); the
   extension has no "tabs" permission. On any other plain-http site the target has no address, so `pageSite` gives
   no host (calls.ts 187, `panelPageSite(undefined)`) and the call asks. The "This page" chip shows that page all the
   same: `pageContext` (panel-worker.ts 101-105) reads the address from the debugger's target list for exactly this
   reason. On https sites (the owner's chatgpt.com) the address is there: the walk's plain-http host is what made it
   show every time. Still a real gap for plain-http sites.
   - The card had no "allow all sites" button: by design since 0.18.x (one question; its Always allow covers every site
     in all profiles, `changes/chrome-ext-one-prompt.md`). Not a bug.

## Scope

In:

1. panel.ts: a card's node is made once per card (by its request id) and kept across re-renders; a live update
   replaces the messages without taking the cards out of the page (the input keeps its text, focus and composition).
   Answer with an empty box (and nothing picked) does nothing instead of sending a skip; Skip stays the way to skip.
2. panel-targets.ts: the tab's address comes from the debugger's target list first, then `tab.url` (as `pageContext`).

Out: anything on the server; the walk's harness.

## Steps

1. The fixes above.
2. Tests: the panel in real Chromium (tests/lib/chrome-panel-fake.ts): type into a card, push stream events, the text
   is still there and Answer sends it; an empty Answer sends nothing. panel-targets: a tab without `url` gets the
   debugger target's address, and its page site.
3. changes note, `chrome:bump patch`.

## Decisions

None (fixes to what [20261129-chrome-side-panel](../../decisions/20261129-chrome-side-panel.md) already says).

## Risks

The panel's rendering order (messages, then cards); the five languages (no new words). Mac, Windows, Linux: the same.

## Tests

`bun run typecheck`, `bun run check:prepush`, the panel and chrome unit tests.

## Result

Built as planned. The new panel test (tests/e2e/chrome-panel-look.test.ts) fails on dev ("QA Test" typed, "" left
after the stream events; an empty Answer sent a skip) and passes here. Two older tests in that file fail on dev as well
(the green-colour check, the picker's "Mac 데스크톱 앱" wording) and are untouched. Extension 0.19.1.
