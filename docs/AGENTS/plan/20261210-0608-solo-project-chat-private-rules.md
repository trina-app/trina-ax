# A project or shared chat nobody else wrote in follows private-chat rules

- Date (UTC): 2026-12-10 06:08
- Branch: `feat/solo-project-chat-private-rules`
- Status: done
- Where: server/src/chat, server/src/integrations/connections, shared/src/api, desktop/src/main, web/src. Why: the
  owner (2026-12-10): "클로드 코드는 자유롭게 보잖아. 왜 더 못한 길로 계속 가는걸까?" (see docs/REPOSITORY-RULES.md)
- Version impact: minor (fewer cards and Auto mode in more chats; one additive migration, older builds ignore it)

## Goal

Team project chats are shared chats by default (migration 292), so a project chat nobody else ever wrote in ran every
strict shared-chat rule: Auto off, no reuse of a yes or an Always for connector changes, a read card per place per
answer, one notice per tool, and the browser notice once per place. A chat where only the person wrote and no guest is
present now follows the private-chat rules.

## Scope

In (asks audit items 1, 2, 5, 6, 7):
- One helper, `server/src/chat/solo-chat.ts` `soloChat`: another person's message (chat or people message) or a guest
  → not solo; once two people wrote or a guest was there, the chat is marked (`chats.not_solo_at`, migration 709) and
  stays not solo.
- Auto for commands: off only when the chat is not solo (server terminal-auto.ts, desktop terminal.ts via
  `shared.solo` on the call, web AutoModePill via `Chat.shared.solo`).
- Connector changes: private-chat rules (the connection's own rule, Always, explicit-ask skip, the 12 h yes) when solo.
- Shared read card: none when solo; otherwise a yes holds for that place in the chat (chat_card_approvals
  `shared_read`, 12 h), not only for the answer.
- One-time "other people in this chat can see…" notices: none when solo; the browser notice once per person.
- Auto mode decides connector changes that reach nobody else and delete nothing (`connector_change`, auto-if).

Out: the address card (url-gate.ts, another agent), terminal checker, folder-pick card, "team files came in"
footer (free-reads PR), answer/project share and Slack post (just-sends PRs), save card and folder-access asks. The
audit's "keep" rows.

## Steps

1. Plan (this file).
2. Migration 709 + helper + unit tests.
3. Turn: solo getter; terminal Auto, read card, notices, connections build ctx.
4. Connections gate; browser notice once per person; Auto kind `connector_change`.
5. Desktop and web Auto pill.
6. Decision file, docs/ASKS.md rows, changes/solo-project-chat-private-rules.md.

## Decisions

`docs/decisions/20261210-solo-project-chat-private-rules.md`.

## Risks

Migration number (709, highest on dev 708). In a solo project chat, what the person's AI reads from places some
project members cannot open is recorded as the person's yes (as the own-folder skip of 20261123-do-then-undo), so the
members who see the chat see the answer; the chat's footer already says how many people see it. Another person's
message or a guest ends it for good.

## Tests

`bun run typecheck`, `bun run check:prepush`, unit tests of the touched areas, `tests/security`, touched e2e.

## Result

Built as planned. Differences:
- The address card part of item 7 (site cards in Auto) is left to the url-gate change (out of scope here).
- The read card's yes holds for the place in the chat via chat_card_approvals `shared_read` (12 h), not with a guest.
- The owner's Bright Data "Run Scraper" card was split into its own PR (#1346, fix/connector-reads-no-ask), merged
  into this branch; here its "shared chat" rules apply only when the chat is not solo.
- Older shared-chat tests whose subject is the strict rules mark their chats not solo (tests/lib/strict-shared.ts).
