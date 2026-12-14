# A link to a message some people here cannot see is sent only shown to everyone

- Date: 2026-12-14
- Status: accepted
- Supersedes: in [Message links and their previews](../DECISIONS.md#message-links-and-their-previews--메시지-링크-미리보기-featmessage-link-previews-2026-11-15-the-owner-plan-docsagentsplan20261114-1705-message-link-previewsmd)
  the "Show message" line (Only show link by default, one quiet line per link, a failure asks nothing) and, for
  snapshots only, "none when a message has more than 5 links of any kind".
- Branch: feat/message-link-share-prompt (plan: [20261214-0621-message-link-share-prompt.md](../AGENTS/plan/20261214-0621-message-link-share-prompt.md); the owner Dion,
  2026-12-14)

- **Ask:** "슬랙처럼 링크를 보내면 자동으로 모두에게 공유하시겠어요 하고 다 보여야지", then "아니요 하면 못보내게해". A real
  user sent a link to a message with the default (Only show link) and the others saw a bare link. When someone sends a
  link to a message some people in the chat cannot see, they get a clear question, and saying no does not send.
- **Rule, the question at Send:** while typing, the box asks the server ahead (POST …/message-links/audience, as
  before; nothing shows). At Send, for links some readers here cannot see: one question for all of them in the box,
  **Show this message to everyone here?** ("이 메시지를 여기 있는 모두에게 보여줄까요?"; "these messages" for more than one),
  with why ("some people here can't see the message you linked; if you show it, everyone here sees what it says and who
  wrote it; to send without it, take the link out"), the cards as they will be stored, and **Show to everyone**
  ("모두에게 보여주기", picked: it has the focus, Enter) and **Cancel** ("취소"). Show to everyone sends with the
  snapshots (showMessages). Cancel, Esc or ✕ send nothing: the text stays as it was, so the person can take the link
  out. Changing the text closes the question; the next Send asks about the text as it is. There is no "link only".
- **Rule, no way around it:** the web box sends nothing it would have to ask about without the answer: a check still on
  its way is awaited; an answer older than a minute is asked again; a failed check (network, 429) is tried once more
  (after Retry-After, at most 3 s) and a second failure stops the send with **Try again** ("다시 시도"). A link that
  may not be shown (`snapshotAllowed`: an AI answer, an app's card, a shared answer; or past the first five linked
  messages) stops the send with the reason ("This link can't be sent here", take the link out). More than 20 linked
  messages stop it too. The server enforces the same on a person's own routes (`linkGate`, POST
  /api/rooms/:id/messages and PATCH …/messages/:messageId): every linked message the sender can see that some reader
  of this message cannot (the room's other members; in a thread, who sees the thread; a reply also sent to the room,
  the whole room) must go with its snapshot, else 409 `link_not_shared` (`link_cannot_share` for one that may not
  be shown), and 400 `link_too_many` past 20. An edit cannot add such a link (an edit makes no snapshot): 409, "send it
  as a new message"; links the message had before are not checked again. The audience question takes up to 20 links
  and says why one cannot be shown (`why`: `kind` or `many`).
- **Rule, more than five links:** a shown message is a card for who cannot see the original also in a message with more
  than five links of any kind (the first five message links); live cards there stay chips (Slack's rule).
- **Kept:** `snapshotAllowed` still refuses AI answers, app cards and shared answers (they carry team-file links and what
  an AI read; sharing them wider has its own way, "대화방에 보내기"), so a link to one that some readers cannot see is
  not sent at all rather than shown. A link the sender cannot see is not theirs to show and goes as it is (it shows
  nothing to anyone who cannot see it, and the answer for it is the same as for a message that is not there). Sends
  that are not a person's own route (the AI's post_to_room through the Team AX connector, a shared answer, an app) are
  not gated and never pass showMessages ("Nothing read is sent wider"): their links stay bare for who cannot see them.
  Cards still show at most five messages per message.
- **Why:** the owner's words; Slack asks "Show message / Only show link" for a private message, and the owner wants
  the message seen, never a bare link by default.
- **Tests:** tests/unit/b-room-link-previews.test.ts (the gate on send and edit, more than five links, why), web
  test/unit/message-link-previews.test.tsx (the plan, the retry), web/test/e2e/room-message-links.spec.ts (the
  question, Cancel, Esc, blocked, failed and Try again, a phone).
- **Version impact:** minor: a user-visible change of how a send behaves, no API break (new optional fields; the
  audience body takes more links).
