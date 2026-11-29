# A custom connector gets its service's icon from the service's own website when it is saved, never on a page view

- Date: 2026-11-29
- Status: accepted
- Supersedes: none
- Branch: feat/connector-icons (the owner, 2026-11-29, Settings › 내 커넥터 screenshot; plan
  docs/AGENTS/plan/20261129-0305-connector-icons.md)

- **Ask:** "각 서비스 아이콘 있잖아? 그런거 가져와서 넣게해줘. AI 에이전트가! AI에이전트로 연결할때만 그렇게 하면 좋을 것
  같긴한데." A connection whose address is not a listed service (AI PM, Bright Data) showed its first letter; the listed
  services, Aside and ego lite show their logos (web/src/lib/connectors.ts, web/src/lib/localApps.ts).
- **Rule, when:** every custom connection is looked for when it is **saved** (made, or given a new address), whoever
  saved it: a person's form or the AI's connect card. The owner's "only when the AI connects" is the AI-only extra
  below; the cheap rule-based look runs for both, because a person who typed an address wants the icon as much and the
  look costs no AI. In the background, one look at a time per server: never in the way of the save, the check or the
  answer. The list's own read never waits for it; when an icon is found, the people who see the connection get the
  quiet `integrations_changed` notice and their lists read again.
- **Rule, where:** the connection's own host's home page, then its registrable domain's (Public Suffix List, private
  section included): `https://mcp.brightdata.com/mcp?token=…` → `https://mcp.brightdata.com/`, then
  `https://brightdata.com/`. Only the scheme, host and port: never its user name, password, path or query (a key can
  be there). No look for an IP address, a single-label name, or a shared platform's pages (`webScope`: blog.naver.com).
  Each site by the team logo's picker (`server/src/onboarding/site-icon.ts`, docs/decisions/20261128-team-icon-from-site.md):
  manifest, apple-touch-icon, link icons of 64 px or more, the site root's two fixed files; never SVG, never og:image.
- **Rule, network:** `fetchBytes` only (web_fetch's rules: public unicast addresses, this server's exit addresses
  refused, the connection pinned to the checked address, every redirect hop checked, ports 80 and 443, no cookies, byte
  and time caps), and nothing while this server does not know its own exit address (as web_fetch; the next list asks
  again). The connection's key, sign-in or header is never part of the look: `fetchBytes` sends no header of the
  connection, and the look never goes through the connection's own client. A demo server never looks.
- **Rule, the AI's extra (hook):** when the rules find nothing and the connection was made by the AI's connect card,
  `setConnectorIconFinder` (server/src/integrations/connections/icon.ts) is asked with the name, the address, the sites
  and the network rules. Nothing is registered by this change: the team logo's AI help (PR #715,
  `onboarding/site-icon-ai.ts runTeamIconAi`) plugs in there with one call. What a finder returns is checked again
  (`checkTeamIcon`, a fresh PNG by `normaliseIcon`) before it is kept.
- **Rule, people:** whoever manages the connection (its owner; an admin for a team one) can upload or remove the icon
  in the connection page's ⋯ (아이콘 올리기 / 아이콘 바꾸기 / 아이콘 지우기). An upload passes the team logo's checks (PNG,
  JPEG or WebP by its bytes, 1 MiB, 32–4096 px) and is stored as a square 256 px PNG. A person's upload or Remove is never
  replaced by a look, also at a new address; Remove leaves the letter and stops the looks. Audited as
  `integration.update` with `changed: ['icon']`.
- **Rule, storage and showing:** one row per connection in `integration_icons` (migration 368, goes with its
  connection). `Integration.iconVersion` says which; `GET /api/integrations/:id/icon?v=<version>` serves our own bytes
  (image only, `default-src 'none'; sandbox`, nosniff; cached for good at the current version) to whoever sees the
  connection (its owner, who may use a team one, an admin), 404 for anyone else. A page never fetches from the service.
  Shown in Settings › Connectors (list and page), Admin › Connected apps, the member's rows of team templates, a
  connector's card in a chat (`AskUserRequest.connection`), and its tool steps (my_<slug>__… / team_<slug>__…, from the
  reader's own list; a listed service's tool steps show its logo too). The letter tile stays wherever there is none.
- **Rule, existing connections:** looked for lazily: the first list that shows one after the upgrade asks for a look in
  the background (no backfill job: a server with many connections spreads them over the first views). A look that
  found nothing is tried again after 7 days, or at a new address.
- **Left out:** a team template's row before the member connected it (no connection to keep an icon for); the AI's own
  find (PR #715).
- **Tests:** tests/unit/c-connector-icons.test.ts, tests/security/lib/integrations-cases.ts,
  web/test/unit/connection-logo.test.ts, web/test/e2e/connector-icons.spec.ts.
- **Version impact:** minor (a new feature and three endpoints).
