# Ask tab: no focus theft inside the minute; Codex gets the tab and an answer within its timeout

- Date (UTC): 2026-12-18 09:21
- Branch: `fix/ask-tab-focus-codex`
- Status: done
- Where: `chrome-extension/src/link.ts`, `server/src/connectors/remote-mcp/browser.ts`. Why: the ask tab (#1535) lives
  in the extension and the MCP browser tools (see docs/REPOSITORY-RULES.md)
- Version impact: patch for the server; extension 0.18.3 (`chrome:bump patch`; 0.18.2 was never released)

## Goal

The real-Chrome walk of 0.18.2 (QA server, Chrome for Testing 158, macOS) found:

1. Every ask raised the browser window: the tab was created `active: true` even inside the once-a-minute focus limit,
   and Chrome raises the window for an active tab.
2. Codex (`codex exec`) declares URL elicitation but cannot show the page: #1535 skipped the tab for it, so the call
   waited 3 minutes with no tab and no link, and Codex told the user about a tab that never opened (the owner's rule:
   Codex works as well as Claude Code).
3. The "not decided yet" text said the question "is waiting in a tab" after the tab was closed.

## Scope

In:
- The extension creates the tab inactive when the focus is not due (it only shows in the tab strip).
- The server always opens the tab (no `!o.elicit` skip); the elicitation wait is cut to what is left of the call's
  50 s budget; after it, the same "not decided yet" answer with the link.
- Wording: "was opened in a tab".
- Decision file and tests.

Out: anything else of the ask flow.

## Steps

1. `chrome-extension/src/link.ts`: `active: focus`.
2. `server/src/connectors/remote-mcp/browser.ts`: open the tab for every client; `elicitMs` capped by `left()`; wording.
3. `bun run chrome:bump patch` → 0.18.3 (0.18.2 was never released; its protocol file goes).
4. Tests: `chrome-ext-link.test.ts` (inactive tab when focus not due), `remote-mcp-browser.test.ts` (elicitation client
   gets the tab, and its call ends within the budget with the link).
5. `docs/decisions/20261218-mcp-ask-tab.md`, `changes/ask-tab-focus-codex.md`.

## Decisions

Changes [20261218-mcp-ask-tab](../../decisions/20261218-mcp-ask-tab.md): the tab opens for an elicitation client too;
a double prompt is better than none.

## Risks

An app that shows the page itself (Claude Code with URL elicitation) now also gets the tab: two places to decide, one
decision.

## Tests

`bun run typecheck`, `bun run check:prepush` (with `chrome:check`), the area tests with the native build.

## Result

Built as planned, with one change: the extension is 0.18.3 (`chrome:bump patch`), not 0.18.2 re-recorded, because
`chrome:check` takes no change at a version already on dev; 0.18.2 was never released. No tag.

Review of #1536: an elicitation app's first call that times out gets the same "call again right away" answer as any
app (Codex showed nothing, so "call again when they reply" still needed a "go on"); its prompt closes only once the
page decided; no prompt when no time is left in the budget. `/browser-ask/<id>` has its own localized tab title
(`browserAsk.docTitle`, six languages).
