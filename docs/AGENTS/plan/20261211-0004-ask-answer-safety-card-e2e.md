# ask-answer e2e: typing while a server safety card waits is a "no"

- Date (UTC): 2026-12-11 00:04
- Branch: `fix/ask-answer-safety-card-e2e`
- Status: done
- Where: web/test (e2e spec and mock server). Why: the spec failed on every run on dev (see docs/REPOSITORY-RULES.md)
- Version impact: none, test and mock only

## Goal

`web/test/e2e/ask-answer.spec.ts` "a server safety check is never answered from the box" expected one `outbox-item`
after typing while a server card waits, and found 0.

## Scope

- The spec and `web/test/mock/server.ts`. No product change.

## Steps

1. Find the commit that broke it (bisect on dev): 9dcd3f4779 (12-01, "typing while my card waits reaches the server
   from the app"), not #1371 or #1342.
2. Model the server in the mock: a send by the asker while their own answer waits on a card inside its call is refused
   (409, routes/chats.ts busy) and the card ends its wait unanswered (ChatRuntime.askerTyped → TurnExec.movedOn).
3. Update the spec to that behavior.

## Decisions

- Stale test, not a product bug. It follows docs/decisions/20261128-stale-approval-cards.md ("Like Claude Code: typing
  a new message instead of answering a permission prompt rejects that tool call") as extended on 12-01 to cards inside a
  running call (9dcd3f4779). The typed text still never answers the card (no POST …/answer).
- Before: the mock took the send and started a new turn at once, so nothing waited.

## Risks

- The mock change affects only the generic ask flow's cards while their turn runs, and only the asker's own send.

## Tests

- ask-answer.spec.ts three times; related specs (send-queue, safety-cards, stale-approval-cards, ...); check:prepush.

## Result

- The spec passes; the card closes unanswered, the message waits and then goes.
