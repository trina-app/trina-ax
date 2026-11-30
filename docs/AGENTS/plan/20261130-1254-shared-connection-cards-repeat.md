# Shared chat: the connection notice that seemed to come every time, and Run Scraper's change card

- Date (UTC): 2026-11-30 12:54
- Branch: `fix/shared-connection-cards-repeat`
- Status: done
- Where: `server/src/chat/tools.ts`, `server/src/integrations/connections/` (tool-allow.ts, tools.ts, text.ts), `server/src/chat/browser-notice.ts`, `turn.ts`, docs, tests.
- Version impact: minor (the notice once per person and connection; Always for a team connection's harmless change; the waiting card's line in the person's language).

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
3. The English line: the waiting card's note (CARD_LATER_NOTE / CARD_LATER_SAVE_NOTE, and ask_user's ASK_USER_LATER_NOTE, English) told the AI to "write
   at most one short line" with no word on the language, right after a long English tool result. Say the line is in
   the language of the user's own messages.

## Tests

- `tests/unit/b-shared-connector-warning-later.test.ts` (new): the notice on the production path.
- `tests/unit/chrome-qa-run3b.test.ts`: the waiting-card notes name the user's language.
- Area: b-shared-connector-warning, b-shared-chat-connections, b-connector-tool-always, b-always-allow,
  b-one-always-allow, b-shared-readonly-tools, b-safety-cards-wait, b-open-questions, b-late-card-answer.

## Result

1. **The notice does not repeat in one place.** On the production path (cards waiting after the answer, the press
   starting the next turn that runs the call again), with two calls at once, a second member, a desktop window and the
   web, the key in the address, on dev and on v0.25.0 (the owner's build): the notice came once per person and project,
   and the next messages and other chats of the project showed only the change card. The binding is stable: the row is
   bound to the stored address and account (`sharedBind`), the place is `p:<project>` for a project chat. It comes again
   only by the rule: a new shared project; **each new shared chat outside projects** (`c:<chat>`); after the person
   wrote a message instead of pressing (the waiting card closes as not done, docs/decisions/20261128-stale-approval-cards.md);
   after Settings › Allowed for Trina removes it; after the connection moves to another address or account (from a build
   with #809, a connection whose address holds its key is sealed once at start-up, so each person sees it once more).
   The new suite locks the production path (none had it: the harness keeps cards inside the call by default).
2. **Run Scraper is a change by Bright Data's own mark**: its MCP server marks `run_scraper` `readOnlyHint: false`
   (`destructiveHint: false`, `openWorldHint: true`): it starts a paid collection job at Bright Data. Its read tools
   (`scrape_batch`, `search_engine`, `get_scraper_results`…) are `readOnlyHint: true` and run with no card. So read-mark.ts
   honours the annotation; nothing to fix there. The card has no Always because a team connection's change in a shared
   chat asks every time (docs/decisions/20261122-connector-always-allow.md, kept by 20261123-shared-connector-warning-once.md
   "Rule, unchanged"). Options (not built, owner rule):
   - A. Keep it (a team account's paid job asks every time in a shared chat).
   - B. (recommended) The person's own Always holds for a team connection's change in a shared chat when the call
     reaches nobody (no recipient argument, no team files, not marked destructive): the card offers "항상 허용" for that
     tool and "<connector> 전체 항상 허용", as for their own connection. Rule A ("Always allow is final everywhere").
   - C. An admin marks a team connection's tool "reads only" in its settings; then it runs as a read for everyone.
3. **The English line was ours and general**: the waiting card's notes (CARD_LATER_NOTE, CARD_LATER_SAVE_NOTE,
   ASK_USER_LATER_NOTE) are English, come after long English tool results, and asked for "one short line" with no word on
   the language. They now ask for it in the language of the user's own messages.

## Owner decision, 2026-11-30 (built in this PR)

The owner chose both changes: [decisions/20261130-shared-notice-once-team-change-always.md](../../decisions/20261130-shared-notice-once-team-change-always.md).

1. The notice is once per person and connection, in every shared chat and project. It is one row (`\0seen:*`), and
   rows kept per place before count. It stays bound to the address and account. Settings shows one line per
   connection, and removing it removes every row. The asker's own Drive and Slack work the same way; the in-app
   browser stays per place. (`tool-allow.ts` warnSeen, keepWarnSeen, listToolAllows, dropToolAllow; `browser-notice.ts`;
   `turn.ts`.)
2. Option B: `tools.ts` sharedAlwaysKey also covers a team connection's call when the call reaches nobody, has no team
   files, is not an `api_request`, and the service marks the tool `destructiveHint: false`. The card then offers
   Always for the tool and for the whole connection. The "asks every time" line (`teamEachTime`) now shows only on
   the cards it still applies to, with wording that says why.
3. Version impact: minor.

## Review of #855 (967459d8c)

- Must-fix: Option B for team connections leaned on rules built for personal ones, so changes such as a webhook, an
  API key, a user with a role, a public repo, a deploy, a callback address or a nested `recipient_email` counted as
  "reaches nobody". Fixed with `teamChangeContained`, which follows the pattern of the create tier: open or egress words
  in the name or title, and delivery or access argument names at any depth, in the schema and in the call. A plain
  `url` still counts as a read target. These calls now ask every time under any Always. Regression tests are in
  b-connector-tool-always.
- Add: `sharedBind` now includes a short hash of the sealed address key (#809), never the key itself. On the way, I
  found that saving the same address with another key was dropped silently, because the marked address looked
  unchanged. It now replaces the sealed key. Tests are in b-shared-connector-warning-later.

## Re-review of #855 (448c5b7f5)

- No wipe on upgrade. Rows bound as `<address>#<account>` (from before the key hash) count and are rewritten to the new
  binding in `boundRow`, `warnSeen` and `listToolAllows` (`legacyBind`). The start-up sealing pass from #809 also moves
  rows bound to the unsealed address, and members' send Always rows, to the sealed address.
- Partial key swap: the server finds every key place, with null where the address already had the mark
  (`service.ts` addressSlots: each mark stands in as a key for the split; kept out of `shared/`, because the browser
  extension builds from it).
  An update to the same marked address fills those places from the stored keys, by place. A mark that cannot be
  filled (a new key place, another address, or an address with only marks) is refused with `addressKeyMissing`.
- `TEAM_DELIVERS` now also covers post, ping, output, upload, sink and push addresses, and buckets.
- Tests: in b-shared-connector-warning-later, a pre-upgrade row, a pre-upgrade `ALL_TOOLS` row, the Settings list, and
  the start-up sealing pass; in c-address-keys, a partial key swap both ways, both keys new, and the refusals.
