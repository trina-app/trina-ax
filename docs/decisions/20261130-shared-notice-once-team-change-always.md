# Shared chats: the connection notice once per person and connection; a team connection's harmless change goes under the person's own Always

- Date: 2026-11-30
- Status: accepted
- Supersedes: the place scope of [20261123-shared-connector-warning-once.md](20261123-shared-connector-warning-once.md)
  ("kept per person, connection and place … A new project or another shared chat outside projects shows it once
  again") and its "Rule, unchanged" line that a team connection's change in a shared chat asks every time; the same
  limit of [20261122-connector-always-allow.md](20261122-connector-always-allow.md) (a change at a team connection's
  service asks every time in a shared chat)
- Branch: fix/shared-connection-cards-repeat (the owner, 2026-11-30, screenshots of a hosted team's Bright Data)

- **Ask:** in a shared project chat the notice "이 채팅의 다른 사람도 Bright Data에서 가져온 내용을 볼 수 있어요. [계속]"
  ("이거 진짜 매번 뜨네?"), then two "Run Scraper" calls on a card with only 안 함 / 허용 and "팀이 함께 쓰는 연결이라,
  공유 대화에서는 바꿀 때마다 물어봐요". The owner decided both points the same day.
- **Rule 1, the notice:** once per person and connection, in every shared chat and project. After one Continue / 계속
  it never comes again for that connection, in any shared chat or project. Kept as one row (`connector_tool_allow`,
  tool `\0seen:*`); a row kept for one place before (`\0seen:p:<project>`, `\0seen:c:<chat>`) counts the same. It stays
  bound to the connection's address and account: a moved connection or another account shows it again. An address
  whose key is sealed apart from it (#809: the stored address keeps only a mark) is bound with a short hash of the
  sealed key as well (never the key), so another key in the same address (another account's) shows it again; this
  binding is the one every Always of the connection has (`sharedBind`). A row kept before the hash was in the binding
  (`<address>#<account>`) is for the key the connection has now (a key swap was never saved before), so it counts and
  takes the new binding; sealing a saved key at start-up (#809) moves the rows bound to the unsealed address (and a
  member's send Always) to the sealed one: no choice is lost on the upgrade. Saving that same address with another key
  now replaces the sealed key (it was dropped silently before: the marked address looked unchanged); a key place left
  as the mark keeps its stored key, by place; a mark no stored key can fill (a new key place, or another address) is
  refused ("paste the whole address, keys included"), never sealed with the keys shifted. Settings ›
  Allowed for Trina lists it once per connection ("Notice seen in shared chats"); removing it removes every row of it
  and the notice shows again. The asker's own Google Drive and Slack the same (`card_always_allow` kind
  `seen:<service>:*`); their "fresh" rule (a guest here, or someone else wrote, and no `room_change` Always) is kept. The
  in-app browser's notice stays per place (it is not a connection). The guest wording stays.
- **Rule 2, a team connection's change in a shared chat:** the person's own Always covers it when the call reaches
  nobody (no recipient argument in the tool's schema or the call, no sending word in its name or title), attaches no
  team files, is not an HTTP API request, the service marks the tool non-destructive (its MCP annotation
  `destructiveHint: false`; MCP's default for a change is destructive, so a tool that says nothing still asks), and it
  opens nothing and delivers nowhere (security review, `tools.ts` teamChangeContained): no word in its name or title
  about webhooks, hooks, keys, tokens, secrets, credentials, passwords, users, members, roles, permissions, access,
  sharing, public, publishing, invites, guests, deploys, DNS, domains, admins, owners, transfers, exports, forwarding,
  subscriptions, notifications, integrations or sign-in, and no argument at any depth (its schema's top level, the call's
  whole tree) named for a delivery or access (an endpoint, a callback, notify or webhook address, a destination or
  target, a redirect, an e-mail, a recipient, a role, a permission, visibility, a domain, an owner, a member or user, a
  token or key). A plain `url` (what a scraper reads) is not one. The card
  then offers "항상 허용" (that tool) and "<connector> 전체 항상 허용" (every tool of that connection that may go under an
  Always), as for the person's own connection, and an Always given there holds in every chat and their scheduled runs
  (one Always, 20261123-one-always-allow.md). A call with recipients, with team files, or of a tool marked (or left)
  destructive keeps asking every time with no Always; its card says why ("…이 작업은 무언가를 지우거나 덮어쓸 수
  있어서, 공유 대화에서는 매번 물어봐요"). No rule names a service or a tool.
- **Why:** the owner: Always allow is final everywhere (Rule A, 20261116-always-allow-final-rule-a.md); asking per place
  and per call made the same person press the same thing again and again. The service's own marks decide what can
  remove something; whether it reaches other people is read from the call as before.
- **Found on the way:** Bright Data marks `run_scraper` `readOnlyHint: false`, `destructiveHint: false` (it starts a
  paid collection job): a change, and now one the person may allow for good. Its reads (`scrape_batch`,
  `search_engine`, `get_scraper_results`) are read-only and never asked.
- **Risk taken:** a teammate's message in a shared chat can now steer a non-destructive change at a team account the
  person allowed for good (a paid job, a new record). Sends to others, team files, anything that may destroy, and
  anything that opens the account or sends its data out still ask. The word lists are a guard, not a proof: a tool whose
  name and arguments say none of these but still delivers out would go under the Always.
- **Tests:** tests/unit/b-shared-connector-warning.test.ts, tests/unit/b-shared-connector-warning-later.test.ts,
  tests/unit/b-shared-chat-everything.test.ts (Drive and Slack), tests/unit/b-connector-tool-always.test.ts (the team
  change's Always; a recipient, a destructive tool, an unmarked tool, a webhook, a user with a role, a nested e-mail and
  a callback address still ask under any Always; a read url and a contained record change do not),
  tests/unit/b-shared-connector-warning-later.test.ts (the key's hash in the binding; another key asks again).
- **Version impact:** minor (fewer notices and cards; an Always offered where none was).
