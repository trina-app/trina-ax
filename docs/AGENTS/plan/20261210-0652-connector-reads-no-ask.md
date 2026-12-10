# Connector tools that only read do not ask as if they could delete or send

- Date (UTC): 2026-12-10 06:52
- Branch: `fix/connector-reads-no-ask`
- Status: in progress
- Where: server/src/integrations/connections. Why: the owner (2026-12-10), on a team Bright Data "Run Scraper" card in a
  project chat that asked every time and blocked the message box: "진짜 스크래핑 왜 계속 묻지??" (see docs/REPOSITORY-RULES.md)
- Version impact: patch (fewer cards for connector reads; Always on more team connector cards; no API or data change)

## Goal

A connector tool whose own name says it reads (search, fetch, get, list, read, scrape, crawl…) was a change when the
service did not mark it read-only, or when its name held a generic word such as "run": a write card every time on a team
connection in a shared chat, with no Always, and words saying it may delete, open the account or send data out.

## Scope

In:
- `read-mark.ts` readishTool: such a tool, with no word that deletes, shares with people or sends to people, no
  recipient argument and no destructive mark, is a read (private chat: no card; shared chat: at most the read card,
  with Always). A call whose own arguments name a recipient or a delivery address is a change after all.
- `tools.ts` sharedAlwaysKey: a team connection's change offers Always unless it deletes (or is marked destructive),
  opens the account, delivers out or reaches others. MCP's "no mark" is no longer destructive.
- The "asks every time" line says only what is still true.

Out: solo project chats (feat/solo-project-chat-private-rules), the composer's wait for an open card.

## Steps

1. Plan (this file).
2. readishTool, sharedAlwaysKey, card line; tests.
3. Decision file, docs/ASKS.md rows, changes file.

## Decisions

`docs/decisions/20261210-connector-reads-no-ask.md`.

## Risks

A name-based read is the service's own word for what the tool does, as a read-only mark is: a connection added by its
address still gets the read card (hintsTrusted). Deletes, sends, shares, recipients and delivery addresses keep their
cards.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/c-connector-reads-no-ask.test.ts`,
`tests/unit/b-connector-tool-always.test.ts` and the connector and shared-chat unit tests.

## Result

(to fill in)
