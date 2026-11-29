# Stop sends the waiting messages right away

- Date (UTC): 2026-11-29 09:47
- Branch: `feat/cancel-sends-queued`
- Status: done
- Where: `web/` (the queue runner in the browser; desktop and phone apps load the same web app). Why: the waiting
  messages live in the browser only (docs/DECISIONS.md "Messages typed during an answer wait and go when it ends")
- Version impact: minor. Visible behaviour change: Stop no longer holds the waiting messages behind "Send now".

## Goal

The owner: "내가 응답중에 응답 취소 하면 그다음 큐에 있는게 바로 질문으로 들어가도록 해줘 클로드도 원래 그렇지 않나?"

Today Stop pauses the person's waiting messages ("The answer was stopped" + **Send now**,
`web/src/lib/sendQueue.ts` `nextStep` returns `{ pause: 'stopped' }`). Claude Code does the opposite: "Press `Esc` to
interrupt the turn without submitting your draft. Claude Code keeps what you queued and sends it right away"
(code.claude.com/docs/en/interactive-mode, "Queue messages while Claude works"). People stop an answer to redirect it;
the redirect is what they queued.

After this change: the stopped answer stays as it is (marked stopped), and the person's waiting messages go out at once
through the normal send, exactly as they would after a finished answer (`combine`: the waiting messages that fit go as
one message, like Claude Code; the rest keep their order for the next answer).

## Scope

In:
- Only a **Stop press in this window** sends the queue: the chat page's Stop (`web/src/pages/Chat.tsx` `onStop`) and
  the room side chat's Stop (`web/src/components/rooms/SideChatPanel.tsx`). One in-memory mark per chat in
  `web/src/store/sendQueue.ts` (`stopSends(chatId)`): when that answer is the newest message and stopped, the runner
  sends instead of pausing. Review (#798) rules for the mark:
  - it survives the 'wait' step while the marked answer still runs;
  - it survives every 409 (plain `turnInProgress`, `earlier_answer_ending`, `shared_chat_next`); it ends only when
    something comes after the answer (the send went through, another answer, someone else's question);
  - Stop pressed while the question is still sending has no answer id yet: the mark takes the first answer after the
    newest one at the press;
  - it also wins over a `stopped` pause another window wrote first;
  - it lasts 60 s (`STOP_SENDS_MS`): an end still unconfirmed after that (up to ~45 min) falls back to "Send now".
- Other stops get no mark: Edit and Regenerate stop the answer before their own new turn (`stopIfRunning`; the
  queue must not jump in between), and server-side stops (requester removed, project left or deleted, shutdown).
- `Chat.ending` after Stop (engine end not yet confirmed, 409 `earlier_answer_ending`): with the mark, the runner waits
  while `chat.ending` is set and sends when it clears, instead of pausing with "error" (today's `takeBack(..., ending)`).
- Update the old decision in a new file `docs/decisions/20261129-cancel-sends-queued.md` and a `changes/` note.

Out: no new UI, no new strings, no server change, no "inject into the running turn" (Claude Code's mid-turn delivery).
A queue restored after a reload still waits for "Send now" when its answer was stopped (unchanged).

## Edge cases

- **Several waiting:** same as a finished answer and as Claude Code: everything waiting goes as one message (`combine`;
  only what would pass the attachment or length limit waits for that answer, in order).
- **One being edited / removed:** a queue under edit is skipped today (`editing[chatId]`); the mark stays until the
  edit ends, then it sends. Removed items are simply not there; an empty queue drops the mark.
- **Shared chat, stop by another member:** the server lets only the person whose turn it is stop it
  (`server/src/routes/chats.ts` API.stop, `shared_chat_runner`). Someone else's stopped answer already does not pause
  my messages (`nextStep` with `me`): they go in queue order as today (server `shared_chat_next`). Only the stopper's
  own queue gets the mark.
- **Stop during an approval card:** the answer ends as stopped; the queued message goes out and closes the asker's
  waiting cards as "not done" (the rule on `fix/stale-approval-cards`, b179229b0). No extra handling.
- **Offline / reconnect:** Stop that does not reach the server leaves the answer streaming, so the runner waits. A
  reload or a second window loses the in-memory mark: today's pause ("Send now"), never a surprise send into a chat
  that moved on.

## Steps

1. `web/src/store/sendQueue.ts`: `stopSends` mark + pump rule (send on the marked stopped answer; wait while
   `chat.ending`); `takeBack` keeps the mark on `earlier_answer_ending`.
2. Call it from the two Stop buttons (not from `stopIfRunning`).
3. Decision file, `changes/cancel-sends-queued.md`, update the comments in `web/src/lib/sendQueue.ts`.
4. Tests.

## Decisions

New: `docs/decisions/20261129-cancel-sends-queued.md` (Supersedes the "pause on Stop" part of docs/DECISIONS.md
"Messages typed during an answer wait and go when it ends" and the private-chat pause line of
docs/decisions/20261118-shared-chat-queued-sends.md "Pauses").

## Risks

No migration, no API or permission change. Same send path, so ownership, budget and engine checks are unchanged. Five
languages: no new strings ("paused stopped" text stays for reloads). Desktop and phone load the web app: no native
change. Race with Edit/Regenerate avoided by marking only on the Stop buttons.

## Tests

- `bun run typecheck`, `bun run check:docs`, `bun run check:prepush`.
- Unit (`web/test/unit/send-queue.test.ts`): marked stop sends; unmarked stop pauses; mark dropped after a newer
  answer; `ending` waits then sends.
- e2e (`web/test/e2e/send-queue.spec.ts`): queue two messages, Stop → one combined message goes, no "Send now", at
  1440 and 390; Edit while running does not send the queue first. Shared chats in unit tests, not e2e.

Size: small, about 60 lines of code + tests, half a day.

## Result

Built as planned in `web/src/store/sendQueue.ts` (`stopSends`, `stopMark`, the pump rule, `takeBack` keeps the mark on
`earlier_answer_ending`), called from the Stop of `web/src/pages/Chat.tsx` and
`web/src/components/rooms/SideChatPanel.tsx`. Decision:
[20261129-cancel-sends-queued](../../decisions/20261129-cancel-sends-queued.md); note: `changes/cancel-sends-queued.md`.

Differs from the plan: an Edit during an answer never showed "Send now" on dev either. Its new answer starts before
the queue can pause, so the waiting messages go after the edited answer. The e2e checks that they do not jump in
first. The a11y spec now audits the waiting message before Stop, because Stop no longer leaves a paused one.

Tests: `bun run typecheck`; `web/test/unit/send-queue.test.ts` 25 pass (6 new; all 6 fail with `stopSends` disabled);
`web/test/e2e/send-queue.spec.ts` 8 pass; `a11y.spec.ts` "no serious accessibility problems" set 10 pass.
PR: https://github.com/trina-app/trina-ax/pull/798
