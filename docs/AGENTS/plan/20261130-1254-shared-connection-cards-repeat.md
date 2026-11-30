# Shared chat: the connection notice that seemed to come every time, and Run Scraper's change card

- Date (UTC): 2026-11-30 12:54
- Branch: `fix/shared-connection-cards-repeat`
- Status: in progress
- Where: `server/src/chat/tools.ts` (the waiting card's note to the AI), tests. No rule changes.
- Version impact: patch (a note to the AI asks for the person's language; tests).

## Ask

Owner screenshots from a hosted team (0.25.0), a shared project chat, team connection "Bright Data" (MCP):

1. "이 채팅의 다른 사람도 Bright Data에서 가져온 내용을 볼 수 있어요. [계속]" came "every time" ("이거 진짜 매번 뜨네?").
   Per docs/decisions/20261123-shared-connector-warning-once.md it shows once per person, connection and place.
2. Right after 계속, a second card: two "Run Scraper" calls, "팀이 함께 쓰는 연결이라, 공유 대화에서는 바꿀 때마다
   물어봐요", only 안 함 / 허용 (no Always). Scraping public pages reads, from the person's view.
3. The AI's line above the card was English in a Korean chat ("I still need your OK on the card…").

## Plan

1. Reproduce 1 on the production path. The suites so far ran with `safetyCardsWait: false` (the harness default), so
   the path production takes (the notice waits after the answer ends, the press starts the next turn, which runs the
   call again: chat/turn.ts cardLater, replayCalls) had no test of the notice. Cover: two calls at once (the notice is
   asked once), the press kept for the project, the next message and another chat of the project with no notice,
   another member's own one notice, a connection whose address holds its key. If it repeats, fix the cause; if it
   does not, say exactly where the notice still comes again by the rule.
2. Find how Run Scraper is classified (read-mark.ts readKind: the service's own readOnlyHint first). Fix a wrong
   classification as a class; anything that would change "a team connection's change in a shared chat asks every
   time" is an owner rule: options with one recommendation, not built.
3. The English line: the waiting card's note (CARD_LATER_NOTE / CARD_LATER_SAVE_NOTE, English) told the AI to "write
   at most one short line" with no word on the language, right after a long English tool result. Say the line is in
   the language of the user's own messages.

## Tests

- `tests/unit/b-shared-connector-warning-later.test.ts` (new): the notice on the production path.
- `tests/unit/chrome-qa-run3b.test.ts`: the waiting-card notes name the user's language.
- Area: b-shared-connector-warning, b-shared-chat-connections, b-connector-always-allow, b-safety-cards-wait,
  b-late-card-answer.
