# The AI makes a service's key on its site and connects it without seeing it

- Date (UTC): 2026-12-01 02:42
- Branch: `fix/ai-moves-web-key`
- Status: done
- Where: server (chat tools, connect_service, prompt), shared (tool input), web (connect card copy), docs. Why: the
  person asked Trina to connect a service and make the key itself, and Trina only showed the connect card again with
  no words (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new AI tool, capture_key, and a new connect_service input; no migration)

## Goal

"<service> 연결해 줘" is enough, like Claude: with a browser connected, the AI opens the service's key page in the
chosen browser (desktop app's browser, a Chrome profile, an app on the computer that drives a browser), signs in as
the browser rule allows, makes the key, captures it into a sealed handle the model never sees, connects with it and
checks it with a real call. The connect card is the fallback only, said in one line, and a turn never ends with a card
alone. The connect check judges a key by a real call, and the AI always learns what a card really ended with.

## Scope

In:
- `capture_key`: reads the page itself (desktop browser and Chrome profiles: a fresh outline of the tab; an app on the
  computer: the latest page its tools returned) and keeps a key shown there in a sealed, short-lived, per-turn and
  per-person handle; the AI gets only "captured N characters from <site> (hidden)".
- `connect_service` takes `capturedKey`: saved through the same create/update path as the card (checks, sealing,
  audit), with no card, when the key's site is the service's own site or the service is a listed one at its official
  address; otherwise the card (the person pastes), with the reason in one line.
- Key-like text in results of apps on the computer is hidden like the other browsers' results.
- One general prompt rule and tool descriptions; the "never create a key / never read or copy a key" lines go; the
  decision file moves this out of "Left out"; the connect card's copy stays true ("the AI moves it without seeing it").
- Card-only turns (every card kind): a plain line with every card, never a card alone (helper branch).
- The connect-time check: judged by a real call; "wrong address" only when it really is (helper branch).
- Card outcomes reach the AI truthfully, also after its turn ended (helper branch).

- Batch 2 of the Claude-parity audit (2026-12-01): no card ends a turn (every card waits inside its call and the
  model goes on with the real outcome, ask_user too; a timeout says what is pending; cards queue instead of "busy"),
  and reversible actions run with Undo instead of a card (trash, stop sharing, own and project skills, memory, big
  downloads and many files, moves, schedules that send nothing), the room-read taint card and the regex place-matching
  go, widening and pick cards only where other people are involved (helper branches fix/card-outcome-and-lead,
  fix/no-taint-cards, fix/undo-not-cards). Measured with the audit's 25 held-out tasks before and after.

Out: the AI pressing Allow on a sign-in (OAuth) consent page in its own browser: the sign-in returns to the team's own
address, which every AI browser blocks by design (decision 20261128-trina-in-chrome); left for its own decision.

## Steps

1. Plan (this file).
2. server/src/chat/captured-keys.ts: the vault (record, capture, take, drop at turn end), never serialised.
3. capture_key tool (chat/tools.ts) on the browser path and for local-app results; step label.
4. connect_service capturedKey path (chat/connect-service.ts), the shared input, the result texts.
5. Prompt (CONNECT_RULE, PAGE_KEY_RULE, noEntrance), tool descriptions, connect card copy (6 locales).
6. Docs: decision file, docs/CONNECTIONS.md, docs/INTEGRATIONS.md, changes/ note.
7. Tests: unit (vault lifecycle, scope, no leak in transcript/tool_events/audit/log), e2e with a local key-issuing
   site and a fake connector in the desktop browser path and the extension path.
8. Merge the helper branches, independent security review, PR, queue.

## Decisions

docs/decisions/20261201-ai-moves-web-key.md (changes the "Left out" line of 20261130-browser-like-claude.md and the
"nothing is connected until the person presses the card's button" line of the chat connect card).

## Risks

Security: a planted instruction could make the AI capture a key and connect it elsewhere: a handle goes only to the
key's own site or a listed service's official address, otherwise the person's card; it lives for one answer of one
person, is never in a tool result, step, tool_event, audit line or log, and joins the turn's redactor.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, unit tests for chat,
connections and browser keys, the e2e above.

## Result

Built as planned, in one branch with four merged parts (each with its own plan and decision):
- capture_key + connect_service capturedKey (this plan; decision 20261201-ai-moves-web-key). After the security
  review a key goes with no card only to its own site and only for a service the person named (or a listed service
  whose own site made it); a team connection, another site or a scheduled run gets the card with its reason.
- The connect check judged by real calls, and card outcomes that reach the AI after its turn ended
  (20261201-0245-connect-check-and-card-outcome).
- Cards never alone, and cards that wait inside their call so the answer goes on (20261201-0244-card-never-alone).
- Undo instead of cards for reversible actions (20261201-0323-undo-not-cards) and no room-read card in the person's
  own chat (…-no-taint-cards).
Different from the plan: the AI pressing Allow on a sign-in page stays out (the return address is the team's own,
which the AI's browsers block by design). The extension changed only through shared step labels and the trash step
field: 0.9.7, not submitted to the store.

