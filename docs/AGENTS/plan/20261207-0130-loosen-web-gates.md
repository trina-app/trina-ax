# The AI sees a web page as shown, and "Allow all websites" covers every address of an allowed site

- Date (UTC): 2026-12-07 01:30
- Branch: `fix/loosen-web-gates`
- Status: done
- Where: server (chat/browser-keys.ts, tools/url-gate.ts, tools/connection-urls.ts), docs. Why: Trina blocked what
  Claude in Chrome and Claude Code simply do (the owner 2026-12-07: "바꿔 전부")
- Version impact: patch (two asks loosened, model view of a page unmasked; no API shape, no migration)

## Goal

1. "Copy the new API key from this page into .env" works: the AI reads a page as it is shown, like Claude in Chrome.
   Only the person's own stored connection keys (the values Trina holds sealed) stay hidden from the AI.
2. Once the person has turned on "Allow all websites", or Always allowed a site, an address with a random-looking
   part, a long name, a user name, or one that repeats what the AI sent earlier opens without a card, like Claude Code
   once a domain is allowed. With nothing allowed the card stays as it is.

## Scope

In:
- `browser-keys.ts`: the browser result for the model hides only stored keys; key-shaped text passes. The key screen is
  still detected (a shared screenshot of a key page is not saved into the chat; the error line and the summary still
  hide key-shaped text). The local-app page text (integrations/connections/tools.ts localPageText) the same.
- The prompt's page-key line and capture_key's description no longer say "[hidden key]".
- `url-gate.ts` gateUrl: a site allowance (①b) and "Allow all websites" (①d) cover marked, user-info and echo
  addresses too. `connection-urls.ts` redirectGuard: an echo redirect to a covered site follows without a card.
- docs/ASKS.md rows `site.web.marked`, `site.web.echo`, `site.redirect`; a decision; a changes file.

Out: chat/tools.ts, always-allow.ts, folder-access-tool.ts, personal-skills.ts (other builders). The log redactor
(secret-scrub.ts) and records stay as they are. The offers on the card (no "Always allow this site" on a marked card)
stay.

## Steps

1. Plan (this commit).
2. browser-keys.ts + local-app text + prompt line + capture_key description.
3. url-gate.ts + connection-urls.ts (redirectGuard takes the user id).
4. Tests: browser key tests (allowed: page key reaches the model; stored key still hidden), url-gate tests (Allow all /
   site allowed: no card; nothing allowed: card), redirect echo test.
5. Decision, changes file, ASKS.md.

## Decisions

docs/decisions/20261207-loosen-web-gates.md, superseding the "key-like text hidden in every text result" hygiene line
of 20261130-browser-like-claude.md (for the model's view) and the "never covered by a site allowance" rule for marked
and echo addresses.

## Risks

Security: a page key now reaches the model and the engine's own session file (as in Claude in Chrome); logs, step
records, tool_events and the audit keep their redactors. A marked or echo address can carry data out to a site the
person allowed for good: that is what Always allow means (Rule A). No migration.

## Tests

`bun run typecheck`, the browser key and url-gate unit tests, web-echo, engine-prompt-pin, `bun run check:prepush`.

## Result

Built as planned. Item 1: `browser-keys.ts` `modelBrowserText` (stored keys only) for the model; key screens still
found; the error line and a local app's error step keep key shapes hidden. Item 2: `gateUrl` ①b / ①d cover marked,
user-info and echo addresses (also ①d while the exit address is unknown); `redirectGuard` takes the turn's person id and
`allowanceCovers`; `opensUnderAllSites` follows. Left as they are: the MCP browser connection's own "not plain" address
ask and a Chrome profile's own site list for marked addresses (both outside this change's files). Public docs updated
(English pages; the ko/zh translations of security-and-permissions were already behind and are unchanged).
