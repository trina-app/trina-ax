# Custom connectors get their service's real icon instead of a letter

- Date (UTC): 2026-11-29 03:05
- Branch: `feat/connector-icons`
- Status: done
- Where: server/src/integrations/connections (component C), web connectors and chat. Why: the icon belongs to the
  connection, which component C owns (see docs/REPOSITORY-RULES.md)
- Version impact: minor, a new user-visible feature (connector icons, upload/remove) and three new API endpoints

## Goal

Settings › 내 커넥터 shows "A" for AI PM and "B" for Bright Data, while GitHub and Aside show their logos. The owner:
"각 서비스 아이콘 있잖아? 그런거 가져와서 넣게해줘. AI 에이전트가!" A custom connector should show its service's own
icon wherever connectors appear, without anyone finding a file.

## Scope

In:
- When a custom connection is saved (made, or given a new address), by a person's form or the AI's connect card, the
  server looks for its icon in the background: the connection's own host, then its registrable domain's home page
  (`https://mcp.brightdata.com/...` → `https://mcp.brightdata.com/`, then `https://brightdata.com/`), with the team
  logo's picker `server/src/onboarding/site-icon.ts` (#711) and its network rules. Never the path, query or the
  connection's auth headers.
- A hook (`setConnectorIconFinder`) for the AI-assisted find of #715, called only when the rules found nothing and the
  AI made the connection. Nothing registered in this PR; #715 is not a dependency.
- Upload, replace and remove on the connection's page (its ⋯ menu), by whoever manages the connection.
- Storage: table `integration_icons` (migration 368), one row per connection, a 256 px PNG, 1 MiB at most, version =
  start of its SHA-256; `Integration.iconVersion`; `GET /api/integrations/:id/icon?v=` serves our own bytes only.
- Shown in Settings › Connectors (list and page), Admin › Connected apps, the team-template rows, the connector's write
  card in a chat, and tool steps (a connector's tool shows its connection's logo; listed services get theirs too).
- Existing custom connectors: looked for lazily, once, on the first list view after the upgrade, in the background (one
  at a time), not a backfill job. A look that found nothing is tried again after 7 days.

Out:
- Team templates without a member's connection (no integration row): letter tile as before.
- The AI-assisted find itself (#715 plugs into the hook).

## Steps

1. Plan, decision file, `changes/connector-icons.md`.
2. Migration 368 and `server/src/integrations/connections/icon.ts` (sites, look queue, store, upload checks, hook).
3. Service + routes: look on create/address change, lazy look on list, upload/remove/serve endpoints, `iconVersion`.
4. Connector cards carry `connection: { id }` (AskUserRequest) so the card shows the logo.
5. Web: `lib/connectionLogo.ts`, the display surfaces, the page's upload/remove, six languages; the web mock.
6. Tests: unit (sites per URL shape, no auth headers or path sent, SSRF guard, upload checks, permissions, lazy look,
   person's choice never replaced), security matrix cases, web unit + e2e (fallback tile, surfaces).
7. QA on a private server copy with public hosts; screenshots at 1440 and 390, light and dark.

## Decisions

`docs/decisions/20261129-connector-icons.md`. Builds on `docs/decisions/20261128-team-icon-from-site.md`.

## Risks

- Migration number: 367 is taken by the open #681 (Slack relay); this uses 368.
- SSRF: only fetchBytes (web_fetch's guard) and only the two site addresses; the exit-address rule as for the team logo.
- Background fetch in tests: none unless the egress address is known (as web_fetch), and demo servers never look.
- Six languages for the five new menu/toast strings.

## Tests

`tests/unit/c-connector-icons.test.ts`, `tests/security/lib/integrations-cases.ts`, `web/test/unit/connection-logo.test.ts`,
`web/test/e2e/connector-icons.spec.ts`.

## Result

Built as planned. Migration 368 `integration_icons`; `server/src/integrations/connections/icon.ts` (sites, background
look queue, lazy look on lists, upload checks, `setConnectorIconFinder` hook for #715); three endpoints; `iconVersion`
on Integration; `AskUserRequest.connection` for connector cards; web `lib/connectionLogo.ts` used in Settings ›
Connectors (list and page), Admin › Connected apps, template rows, connector cards and tool steps; the page's ⋯ has
아이콘 올리기/바꾸기/지우기 (a phone through the device rows). QA on a private server copy with public MCP hosts:
Bright Data, Context7, Exa and Hugging Face got their icons, DeepWiki (no raster icon on its site) and an unresolvable
API kept the letter tile.
