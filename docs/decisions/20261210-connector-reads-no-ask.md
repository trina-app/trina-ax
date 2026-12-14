# Connector tools that only read do not ask as if they could delete or send

- Date: 2026-12-10
- Status: accepted
- Supersedes: in part [20261130-shared-notice-once-team-change-always](20261130-shared-notice-once-team-change-always.md)
  (a team connection's change with no non-destructive mark asks every time) and
  [20261122-connector-always-allow](20261122-connector-always-allow.md) (a tool not marked read-only is a change)
- Branch: fix/connector-reads-no-ask (the owner, 2026-12-10)

- **Ask:** the owner, 2026-12-10, on a team Bright Data "Run Scraper" card with ~20 public LinkedIn post addresses in a
  project chat ("Bright Data에서 "Run Scraper" 작업을 해요 · … 무언가를 지우거나, 다른 사람에게 열어 주거나, 밖으로 보낼 수
  있어서 공유 대화에서는 매번 물어봐요."), which also held the message box: "나한테 계속 물어보는데? 이게 맞는거야?" and
  "진짜 스크래핑 왜 계속 묻지??".
- **Rule:**
  1. A connector tool whose own name or title says it reads (search, fetch, get, list, read, scrape, crawl, extract…),
     with no word that deletes, shares with people or sends to people (a noun such as "posts" counts only as the verb),
     no recipient argument in its schema and no destructive mark from the service, is a read
     (`server/src/integrations/connections/read-mark.ts` readishTool). A generic word such as "run" or "start" does not
     make it a change. In a chat only the person sees: no card (a connection added by its address still gets the read
     card, as for a read-only mark). In a shared chat: at most the read card, which offers Always; never the write card.
  2. Its call is a change after all when its own arguments name a recipient or a delivery address (a callback, a
     webhook): the write card, no Always.
  3. A team connection's change offers Always (per tool, per person, like Claude Code's "don't ask again" for an MCP
     tool) unless it deletes (or the service marks it destructive), opens the account, delivers out or reaches other
     people. MCP's "no mark" no longer counts as destructive. The "asks every time" line says only that.
- **Why:** Claude Code asks once per MCP tool and offers "don't ask again"; a scraper of public pages deletes, shares
  and sends nothing. The card's words claimed risks the call does not have.
- **Left out:** a project chat only the person wrote in following the private-chat rules (its own change,
  feat/solo-project-chat-private-rules); the message box waiting for an open card.
- **Tests:** `tests/unit/c-connector-reads-no-ask.test.ts`, `tests/unit/b-connector-tool-always.test.ts`.
- **Version impact:** patch.
