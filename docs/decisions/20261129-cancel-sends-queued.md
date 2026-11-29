# Stop sends the waiting messages right away

- Date: 2026-11-29
- Status: accepted
- Supersedes: the "pause on Stop" part of docs/DECISIONS.md "Messages typed during an answer wait and go when it ends"
  and the private pause on one's own Stop in [20261118-shared-chat-queued-sends](20261118-shared-chat-queued-sends.md)
  "Pauses"
- Branch: feat/cancel-sends-queued (the owner, 2026-11-29: "내가 응답중에 응답 취소 하면 그다음 큐에 있는게 바로 질문으로
  들어가도록 해줘 클로드도 원래 그렇지 않나?"; plan
  [20261129-0947-cancel-sends-queued](../AGENTS/plan/20261129-0947-cancel-sends-queued.md))

- **Ask:** Stop during an answer sends the waiting messages as the next question, like Claude Code ("Press `Esc` to
  interrupt the turn without submitting your draft. Claude Code keeps what you queued and sends it right away",
  code.claude.com/docs/en/interactive-mode).
- **Rule:** a Stop **pressed in this window** (the chat page's Stop, the room side chat's Stop) marks the chat
  (`web/src/store/sendQueue.ts` `stopSends`). When the answer it stopped is the newest message and shows as stopped, the
  waiting messages go at once through the normal send, exactly as after a finished answer (`combine`: one message,
  the rest keep their order). The stopped answer stays as it is.
- **The mark** is in memory only. It names the running answer at the press, or, while the question is still on its
  way, the first answer after the newest one at the press. It lasts through the wait for the answer to end and through
  every 409 (an answer still running; `shared_chat_next`; `earlier_answer_ending`, which it waits out instead of pausing
  with an error: it tries again once `Chat.ending` is seen to clear, or after 5 s, 10 s, then 20 s for a window that
  never hears chat.updated), and wins over a `stopped` pause another window wrote first. A Stop that failed, or one
  pressed while the question was on its way when that send failed, leaves no mark (`stopAndSendQueued`). It ends when
  anything comes after that answer (the send went through, someone else's question, another answer) or after 60 s
  (`STOP_SENDS_MS`): a stop whose end stays unconfirmed for longer (up to ~45 min) falls back to "Send now".
- **Unchanged:** Edit and Regenerate stop the answer without the mark (their own turn goes first; the waiting messages
  then wait for that answer). Stops the server makes (the asker removed, the project left or deleted, shutdown), a
  reload or another window after a Stop, and failed answers still pause with "Send now". Shared chats: only the person
  whose turn it is can stop it (API.stop), so only their queue is marked; the others' messages keep their place in line.
- **Several windows:** a pause is written onto the stored copy, never this window's older copy: when another window
  sent or removed the messages, nothing comes back.
- **Left out:** no server change, no new UI or strings, no mid-turn delivery (Claude Code hands queued messages to the
  running turn between tool calls; Trina still waits for the turn to end).
- **Tests:** web/test/unit/send-queue.test.ts (Stop sends; Stop while sending; another window's pause; 409 then ending
  then send; the 60 s fallback; a shared chat with shared_chat_next), web/test/e2e/send-queue.spec.ts (Stop at 1440
  and 390; Edit does not send first), web/test/e2e/a11y.spec.ts.
- **Version impact:** minor (Stop visibly behaves differently).
