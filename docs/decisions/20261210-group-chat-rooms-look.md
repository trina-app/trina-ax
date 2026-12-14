# A shared group chat looks like a team chat room: Slack-style runs, no bubbles, no sides

- Date: 2026-12-10
- Status: accepted
- Supersedes: the look in [20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md) ("my messages on the
  right, others' on the left with avatar and name, Trina's answers wide on the left; a message to Trina has a ✦ tag")
  and its answer head "✦ Trina · time · for <asker>"
- Branch: feat/group-chat-rooms-look (plan: [docs/AGENTS/plan/20261210-1346-group-chat-rooms-look.md](../AGENTS/plan/20261210-1346-group-chat-rooms-look.md);
  the owner-reviewed mockup proto-cuts-v3, https://claude.ai/artifact/QqQGD9jaKna7uadoAm9K5j, "나란히 비교")

- **Ask:** a shared group chat and a team chat room, side by side, should read the same. Two looks for "people talking"
  in one app (KakaoTalk bubbles in chats, Slack runs in rooms) is one too many.
- **Rule, one layout:** a group chat draws its timeline with the rooms' runs, through the one component
  `MessageRuns` (web/src/components/rooms/MessageRun.tsx) that a room's timeline and thread and a chat answer's old
  thread use too: one author's messages close together (5 minutes, one day) are one run under one face, name and time;
  a date line starts each day; a phone hides a run's time that reads as the one above; a who-sees line (added, removed,
  left, a restored file) is an event line that cuts the run. Each message is a room-style row that lights up under the
  pointer. No bubbles, no left and right: my own messages sit in my run like anyone's.
- **Rule, Trina:** each answer is a row of a run under her face and name ("트리나") and the time it started, full
  width, drawn exactly as before (steps, file chips, the preview beside the chat, 복사 and 다시 만들기 under it, its
  old thread's line). The "✦ 트리나에게" tag on a question and "· 민지에게" after her name are gone: the orange "@트리나"
  token in the question already says who it is for. A question to Trina starts no run of its own: it sits in its
  asker's run with their people messages. A quiet line under an answer (the answer to its cards, the server's continue
  after a restart) stays in her run.
- **Rule, actions:** a computer has the rooms' hover bar on every row: 답장 as its icon and ⋯ with the rest (copy,
  edit, delete on a people message; 싫어요, 새 채팅으로, send to a room or Slack on an answer). No reactions (deferred).
  A touch screen opens the one action sheet with a long press, as before.
- **Rule, quotes and lights:** a reply's quote is a thin bar with the name above the words (✦ before Trina's), above
  the reply's words. A tapped quote's original and a mention opened from 알림 light only the row (its rounded box), so
  the light starts under the run's name and time line.
- **Rule, words and quotes:** every message's words can be selected with a mouse (a touch screen keeps the long press).
  A quote is one line with "…", no wider than a short sentence, its words plain: no Markdown marks, code blocks, table
  cells or $math$, and a quoted question without its "@트리나" call.
- **Rule, which AI answered:** a group chat's answer has no ⓘ in its row; the hover bar's ⋯ menu names the model under
  its items (the phone sheet's title already does).
- **Not done, the room box:** a ✦ in a room's box was tried and cut in review. A room already opens the ✦ side chat
  from its header ✦ and its "ask Trina" line, and a ✦ that does something else than the group chat's ✦ confuses.
- **Unchanged:** what each viewer may see (the hidden-answer and withheld checks, quotes rendered per viewer, guest rules,
  confidential chats never shared), where a send goes, the notice levels, the server and its data.
- **Left out:** "대화방에 보내기 → thread" (its own PR), reactions, the work card.
- **Tests:** `web/test/unit/message-runs-shared.test.tsx` (one component for rooms and group chats),
  `web/test/unit/group-chat.test.tsx`, `web/test/e2e/group-chat.spec.ts` at 1440 and 390.
- **Version impact:** minor (a visible new look for every shared group chat; no data change).
