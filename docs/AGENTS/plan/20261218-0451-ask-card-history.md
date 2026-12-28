# An answered question card stays in the chat, with its answer

- Date (UTC): 2026-12-18 04:51
- Branch: `fix/ask-card-history`
- Status: done
- Where: server/src/chat (open questions, the ask_user step) and web/src (answer flow). Why: the card is the AI's
  question in a chat; the server keeps it on the call's step and the web draws the step (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A fix of what a chat shows; no new API field, no migration.

## Goal

Owner report 2026-12-18 (Trina AI chat, Claude engine): the AI wrote reply drafts, asked "send them?" on a question
card, the owner answered, and afterwards the chat showed only the AI's text and "작업 3단계". Neither the card nor the
answer was left in the chat.

What the server and the web do today (reproduced with the test harness, Claude and Codex fake engines):

- The card itself is never kept as a card. Answered inside the call, it closes (`turn.request.closed`) and the only
  trace is the ask_user step's `answer` line ("question → choice"), drawn as a small row under the folded step list.
- Answered after the call's wait ran out (the card stayed open after the answer: chat/open-questions.ts), the answer
  becomes the next message ("✓ 보내기 선택함" with no question), and the asking step is never settled: it keeps
  `waiting` ("Waiting for your answer on the card") and never gets the answer, after a reload too. The same when the
  person writes a new message instead of answering: the step keeps waiting forever.

Like Claude Code, the chat should read: the question, then the answer as a settled line, at the place it was asked.

## Scope

In:
- Server: a question kept after the call's wait remembers its step (open_questions.call_meta `askStep`). When the
  question closes (answered later, or the chat went on without it), that step is settled the same way the in-call
  answer settles it: `answer` ("question → choice", option labels; typed text as the marker), `detail`, no `waiting`;
  unanswered: "Not answered". One helper writes the step's answer for both paths.
- Web: an answered ask_user step leaves the folded step list and shows as its own settled question card in the answer
  flow, where it was asked: the question, then the answer, nothing to press. Every chat that draws an answer flow gets
  it (the Trina AI chat, side chats, project chats).
- An answered card is never answerable again after a reload (GET …/requests no longer lists it): covered by tests.

Out:
- Typed text stays out of the record (docs/AGENTS/plan/20261202-0337-ask-answer-secrets.md: a password typed on a card
  was kept in the clear). The settled card shows the marker for typed words; a later typed answer is the person's own
  message bubble as today.
- Server checks raised inside another tool's call (their answer line stays under that tool's step), the mobile app.

## Steps

1. Test first: an in-call answer, a later answer and a moved-on question, Claude and Codex, private and project chat:
   after a reload (GET messages) the ask_user step holds the question and the answer and is not waiting, and GET
   …/requests lists no answered card.
2. Server: `askStepAnswer` (ask-record.ts) used by the ask_user tool and by the later path; `saveQuestion` keeps the
   step id; `closeChatQuestions` returns it with the answer; the runtime settles the step when it closes questions.
3. Web: answerFlow item `ask` for an answered ask_user step; `AskSettled` draws it; web unit tests.
4. changes/ask-card-history.md, typecheck, check:prepush, unit tests of the area.

## Decisions

None new. Follows docs/decisions/20261201-card-never-alone.md ("Cards wait inside the call") and the ask-answer-secrets
plan.

## Risks

Shared chats: the step's answer stays the runner's alone (store.ts strips `answer` for others, unchanged). No migration
(call_meta is JSON). Five app languages: no new words on the server; the web uses existing i18n keys where it can.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit (open questions, card answer, the new test), web unit tests for
the answer flow.

## Result

Built as planned. Server: `askStepAnswer` (chat/ask-record.ts) writes the step for both paths; `saveQuestion` keeps
`askStep`; `closeChatQuestions` returns the question's card, answer and step; `settleAskStep` (chat/turn.ts) settles it
when the runtime closes questions for a new turn. A card of several questions now gets one "question → choice" line per
question on the step (it was the labels only). Web: `askSettled` / `askLines` (lib/answerFlow.ts) and
`components/chat/AskSettled.tsx`. Tests: tests/unit/b-ask-card-history.test.ts (Claude, Codex, project chat; inside
the call, after the wait, moved on; typed words; several questions), web/test/unit/answer-flow.test.tsx.

Not found: the exact path the owner's chat took (no access to that team's data). Both server paths were checked with
the fake engines; the later path is the one that left the step waiting with no answer, and both left the question only
as a row of the folded step list.
