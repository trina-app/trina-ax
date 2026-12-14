# A link to a message some people here cannot see: Slack's question at Send, never skipped

- Date: 2026-12-14
- Status: accepted
- Supersedes: in [Message links and their previews](../DECISIONS.md#message-links-and-their-previews--메시지-링크-미리보기-featmessage-link-previews-2026-11-15-the-owner-plan-docsagentsplan20261114-1705-message-link-previewsmd)
  the "Show message" line (Only show link by default, one quiet line per link, a failure asks nothing) and, for
  snapshots only, "none when a message has more than 5 links of any kind".
- Branch: feat/message-link-share-prompt (plan: [20261214-0621-message-link-share-prompt.md](../AGENTS/plan/20261214-0621-message-link-share-prompt.md); the owner Dion, 2026-12-14)

- **Ask:** "슬랙처럼 링크를 보내면 자동으로 모두에게 공유하시겠어요 하고 다 보여야지". A real user sent a link to a
  message with the old default (Only show link) and the others saw a bare link. The owner then said "아니요 하면
  못보내게해" and, the same day, replaced it with "오키오키 슬랙이랑 같이 ㄱㄱ": match Slack. Show to everyone is the
  primary and default answer, Send link only stays and sends the link, Cancel sends nothing; the question is never
  skipped.
- **Rule, the question at Send:** while typing, the box asks the server ahead (POST …/message-links/audience, as
  before; nothing shows). At Send, for links some readers here cannot see, one question for all of them in the box:
  **Show this message to everyone here?** ("이 메시지를 여기 있는 모두에게 보여줄까요?"; "these messages" for more than
  one), with why, the cards as they will be stored, and **Show to everyone** ("모두에게 보여주기", primary),
  **Send link only** ("링크만 보내기") and **Cancel** ("취소"). Show to everyone sends with the snapshots; Send link only
  sends the text as it is; Cancel, Esc or ✕ send nothing and the text stays. Changing the text closes the question.
  The focus goes to the question itself, not to a button: Enter there gives the primary answer, but not a held Enter
  and not within 400 ms of the question showing (the Enter that sent must not show a private message by itself); Space
  or the next words typed answer nothing. Show to everyone shares only the set of messages shown in the question: if a
  fresh check at that moment finds another set, the question shows again. Anything changed in the box during the check
  (text, files, "also to the room") stops that Send.
- **Rule, never skipped:** the check is made again at every Send unless its answer is under a minute old (and after
  every send, so a send the server refused asks again); a check still on its way is awaited; a failure (network, 429) is
  tried once more (after Retry-After, at most 3 s) and a second failure asks with **Try again** (primary), Send link
  only or Cancel. More than five links of any kind no longer skips the question.
- **Rule, what cannot be shown:** a link whose message may not be snapshotted (`snapshotAllowed`: an AI answer, an
  app's card, a shared answer) or past the first five linked messages gets a short note ("an AI answer or an app's
  message can't be shown here; they'll see only its link"); alone, the question becomes that reason with Send link only
  (primary) and Cancel. More than 20 message links (more than the server checks): "Too many message links to check", with its note.
- **Rule, the server:** a person's own send (`linkGate`, POST /api/rooms/:id/messages) with a link to a message the
  sender can see and some reader of this message cannot (the room's other members; in a thread, who sees the thread; a
  reply also sent to the room, the whole room) is refused (409 `link_not_shared`, "choose Show to everyone or Send link
  only") unless it carries that snapshot or `linkOnly: true` (the question was answered). More than 20 message links
  without `linkOnly`: refused alike. A link to a deleted original or one naming the wrong thread shows nothing to anyone
  and is not asked about. An edit (PATCH, `linkGate`) cannot add such a link (an edit cannot ask or make a snapshot):
  409, "send it as a new message"; links the message had are not checked again. The audience question takes up to 20
  links (with their thread, `rootId`) and says why one cannot be shown (`why`: `kind` or `many`).
- **Rule, more than five links:** a shown message is a card for who cannot see the original also in a message with more
  than five links of any kind (the first five message links); live cards there stay chips (Slack's rule).
- **Kept:** `snapshotAllowed` still refuses AI answers, app cards and shared answers (they carry team-file links and what
  an AI read; sharing them wider has its own way, "대화방에 보내기"): those go as links only, with the note. At most five
  shown messages per message. A link the sender cannot see is not theirs to show and goes as it is (the answer for it is
  the same as for a message that is not there). Sends that are not a person's own route (the AI's post_to_room through
  the Team AX connector, a shared answer, an app) are not gated and never make snapshots ("Nothing read is sent
  wider"): their links stay bare for who cannot see them.
- **Tests:** tests/unit/b-room-link-previews.test.ts (the gate, linkOnly, deleted and wrong-thread links, more than five
  links, the audience `why`), web test/unit/message-link-previews.test.tsx (the plan, the retry),
  web/test/e2e/room-message-links.spec.ts (the question, the double Enter, Send link only, Cancel, Esc, a link that
  cannot be shown, a failed check and Try again, a phone).
- **Version impact:** minor: a user-visible change of how a send with message links behaves; no API break (new optional
  fields; the audience body takes more links).
