# A question never asks about something the person cannot see

- Date (UTC): 2026-12-16 08:04
- Branch: `fix/ask-shows-content`
- Status: done
- Where: server/src/chat, shared/src/tools.ts. Why: the question card and the answer's text are made there (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a fix of what a question shows; no new setting, screen or API

## Goal

The owner asked for a mail reply. The AI read the mail, thought, and opened a card "Send the reply with this draft?" with
no draft anywhere: only the server's line for a card without words. A person must always see what a question asks them
to decide, on Claude Code, Codex and the API engine.

## What the code does today

- A connected service's send already has its own card with the recipients, subject and text
  (`integrations/connections/tools.ts` gate). None shows where the person chose Always allow, a team rule sends without
  asking, or they said yes to the same recipients (or that very draft) earlier in the chat. Auto mode and an explicit
  request never skip a send's card.
- The question in the bug is the AI's own `ask_user`. Nothing in that call says what it refers to, so the server cannot
  know that something is missing.
- Text the AI did write can be hidden: where the chat is in Korean, Japanese or Chinese, a piece in Latin letters before a
  call folds under "Thinking" (`chat/turn.ts` endPiece). An English draft in a Korean chat is such a piece.

## Scope

In:
1. `ask_user` gets one required argument, `content`: the whole text the question is about, or "" when the question and
   its options say everything. A call without it goes back to the AI like any invalid call.
2. The server writes `content` into the answer, above the card, unless the answer already shows it.
3. A piece in Latin letters right before a question folds only when it is a working note (short sentences), not a text.
4. The tool's description: to send or change something, call the tool; its own card asks. When the person said to check
   with them first, ask first, since Always allow or a team rule can mean that no card comes.

Out: the send cards, Always allow, the question card's look, the wire format.

## Why this design

- In the answer, not in a new field of the card: it stays after the press (the person who picks "change something" still
  has the draft in front of them), formats and wraps like any answer at 390 px, and every client shows it, old ones
  too. No new field on the wire, no new string, no new button.
- Required, not optional: the AI has to say each time whether the question stands alone. "" costs a simple question
  nothing. An optional field would be left out in exactly the case of the bug.
- No text matching. What is left: an AI that says "" although the question refers to something unseen. The server cannot
  tell that from a simple question; the argument's description is what guards it.
- Shared chats: the content is the answer's text, so the answer's own rules hold (the people of the chat see it, a later
  joiner does not see an answer made from a connected service, secrets are hidden). The question and its step stay the
  asker's alone. The argument says the content goes into the answer.

## Steps

1. The argument, its checks and description.
2. Write it into the answer; the folding rule.
3. Tests, decision, change note.

## Decisions

docs/decisions/20261216-ask-shows-content.md. Adds to 20261201-card-never-alone.md; that rule is unchanged.

## Risks

The fake engine of the tests plays an AI that fills in the argument. No migration, no UI string.

## Tests

`bun run typecheck`, `bun run check:prepush`, a new tests/unit/ask-shows-content.test.ts and the unit and security tests
that raise a question. A try with the real Claude Code engine on made-up data.

## Result

Built, then changed after an independent review of the first version: one refusal per answer for a missing `content`, a
revised draft always shows, folding no longer depends on which event comes first, line breaks hold, scheduled runs show
the text, and the AI asks first only where no send card comes (the connection's line says so). The decision file has the
final rules.

Real Claude Code on a made-up mail service (no real mail), with the final description: 5 simple questions and 5 drafts, no
call refused, no filler, every card and every draft shown. Where a send card does come and the person said "ask me first",
2 of 4 runs still asked before it, both when the person left the wording of the reply to the AI. Codex with the final description is not verified: this Mac's
Codex login was at its usage limit. With the first version's description it left `content` out of most first calls.

Looked at in the web app at 390 px: To, Cc, Subject, body and signature keep their lines above the card, nothing overflows.
