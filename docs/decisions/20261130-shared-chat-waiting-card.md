# A teammate's message closes an earlier answer's web page card; the AI names who can answer the rest

- Date: 2026-11-30
- Status: accepted
- Supersedes: in part, "Shared chats: only the asker's own message closes the asker's cards" in
  [20261128-stale-approval-cards.md](20261128-stale-approval-cards.md), for read cards only (web_fetch)
- Branch: fix/shared-chat-waiting-card (the owner, 0.25.0, a shared project chat)

Plan: docs/AGENTS/plan/20261130-1134-shared-chat-waiting-card.md.

- **Ask:** 강현's research stopped on a web page card (web_fetch's address card: "웹 페이지 가져오기 · 답을 기다리는 중").
  dion wrote "테스트"; the AI told dion to allow it on the card, which only 강현 can press. dion said "긱뉴스 빼고 진행해"
  and the work ran again in dion's turn, while 강현's card stayed open and pressable: a late press would run the old
  line of work beside the new one.
- **Like Claude Code:** one line of work. A permission prompt nobody answers does not wait beside the work that went on.
- **Rule:** in a shared chat another person's own typed message (the same messages that close a person's own cards:
  not a press, a scheduled run, Slack or a server turn) closes the asker's waiting **read** cards (`READ_CARD_TOOLS`:
  web_fetch, which opens one web page and changes, saves or sends nothing), when every waiting card of that answer is
  one (`closeChatQuestions`). A no to a read is always safe and nobody else's yes is ever taken, so the asker's consent
  is untouched. The asker sees the card close and its step say "답하지 않고 넘어가서 하지 않았어요" (`moved_on`, the
  existing neutral words); a late press gets 409. The new turn's engine message names whose request stopped there
  (`<closed_card>`, who, never the page) and tells the AI to do the redirect once, or say in one line that the request
  stopped before that page.
- **Send and write cards are unchanged:** a send, write, delete, share, post or any connector call card (and every card
  of an answer that has one) stays the asker's alone, as decided on 11-28. A teammate's turn is now told whose card
  still waits and that only they can answer it (`<others_card>`): the AI never sends this person to press it.
  Only cards asked on the branch the turn goes on from count (a card of another branch is not in this conversation).
- **A late press after others wrote:** the pressed call itself still runs first, exactly once, as the asker approved it
  (replayCalls; the asker's consent, 20261128-stale-approval-cards.md). After it, the turn's engine message says who
  wrote since the card was asked (`<since_card>`), so the AI checks what was done meanwhile and does not repeat the
  follow-up work. It cannot undo or skip the approved call; it only keeps the rest of the work from running twice.
- **A guest's message:** a guest in the chat is another person like any other: their own typed message also closes a
  member's waiting read card, as it already closes the AI's questions. That is only ever a no (nothing opened, nothing
  of the member's approved), so it gives a guest no reach into the member's access. Not gated by `restricted`: those
  are the server's own draft and judge turns, which have no typed message and never close a card
  (`questionsWaitInCall`); `<others_card>` skips them only because they say nothing to a person.
- **Everyone sees the card go:** the settled step is sent to every other viewer with an open window who sees that answer,
  as each sees it (LiveAnswer.step), not only to the asker: the waiting row does not stay until a reload.
- **Left out:** browser site cards (the asker's own desktop browser, whose call may click or type) stay the asker's.
  Who the AI waits for (Chat.waitsFor) is unchanged.
- **Tests:** tests/unit/b-shared-chat-others-cards.test.ts (fake engine through the real launcher and gate);
  the late press's engine message holds `<since_card>` (the fake engine's session); another viewer gets the settled
  step; b-late-card-answer and b-shared-chat-opposite-requests unchanged.
- **Version impact:** patch.
