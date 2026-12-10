# Sending an answer to a room just sends it: the press is the approval

- Date: 2026-12-10
- Status: accepted
- Supersedes: [A share blocked by hidden earlier answers says which room, how many people, and what to do](20261208-share-hidden-message.md);
  for the button, [Send to conversation: ask only for what someone in the room can't open](20261120-send-to-room-who-can-see.md)
  (its confirm step, its Always allow reading and its provenance line); for post_to_room's card, the "N people can't see
  some sources" line of the same file
- Branch: fix/answer-share-just-sends (the owner, 2026-12-10)

- **Ask:** in a private chat about LG supplier registration the owner pressed "대화방에 보내기" for the room "[26.12-] LG
  uplus" (4 people). It refused twice: "이 대화는 전에 대화방 내용을 읽었는데, 어느 방인지 기록이 없어요. 받는 사람 중
  2명은 '#전체' 방의 예전 답 일부를 볼 수 없어서 …". The owner: "이게 뭔 ㅈ소리임", then "그냥 이 메세지를 전달하겠다는데
  저 방으로. 왜케 뭐가 많아?" and "내가 승인을 하니깐 전달을 하는거지".
- **Rule:** the person's own press is the approval. The button (an answer's 대화방에 보내기, and a room side chat's
  "send here") sends at once: no preview, no confirm step, no warning card, no refusal for what the chat read. The toast
  offers Undo (10 s, deletes the message) and Open (the room). A room side chat's "send here" shows no toast: its
  "✓ Sent · View" line under the answer is the notice. An app talking to an older server that still answers "confirm"
  says in a toast that nothing went and the server needs an update. Linked files stay links: people who could not open them still cannot. What the
  answer itself made beside the chat (a video, a page) goes with it as files, as before.
- **Kept:** the secret redactor on the text and the artifacts; room membership and the right to post there (a room I
  left, a thread root that is gone, a guest's limits); the sending budget; a confidential chat is never sent; the audit
  row `room.answer_share` (now `confirmed: true`, the press). The AI's `post_to_room` keeps its one card: there the card
  is the person's approval of the AI's action, and it may still offer copies of linked files. Its "some sources" line and
  the hidden-answers refusal are gone, as on the button. The card no longer shows the line, but a source some people
  there cannot see still brings the card back for a later post to the same room in that chat (the earlier yes did not
  cover content from it: card-approved-once).
- **Removed:** the hidden-answers hard stop (`answer_share_hidden`, both 'read' and 'unseen'), the provenance confirm
  ("N people in this conversation can't see …"), the attach switches and the `direct` path. Old apps' `confirm`,
  `confirmKey`, `preview` and `attach` are accepted and ignored. The i18n keys and tests of the removed checks are gone.
- **Why the old reasoning no longer holds:** 20261208 kept the stop because "the sender cannot see what is hidden from the
  recipient, so their yes decides nothing". The owner rejects that frame: forwarding an answer is the sender's own act,
  like forwarding a message in Slack, and the sender answers for what they forward. In the reported case nothing hidden
  was even in the answer: the fallback for a chat whose read rooms were not recorded took every room where any recipient
  had hidden answers or a history not yet worked out, so nearly everyone who joined #전체 late blocked every share.
- **Root cause of the false stop (for the record, not kept as a rule):** room tools mark `chats.rooms_seen` before they
  read anything; a new session clears the read scope but keeps `rooms_seen`; so a chat ends up "read rooms, which not
  recorded". With the check gone the button no longer needs to know which rooms were read, so recording them was not
  added.
- **Not changed:** the project-chat share (`chatShareHidden`) and Slack's "Post to channel" (`postHidden`) keep their
  checks; post_to_room's explicit-ask rule (the floor) is unchanged. Reopen them with the owner if they should follow.
- **Order:** the button checks the room, a repeat of the same request, the thread and the sending budget before it
  waits for anything the answer is still rendering: a room I am not in is 404 at once and starts no render.
- **Tests:** tests/unit/b-card-approved-once.test.ts (a later post from a room someone there cannot see: the card
  again), tests/unit/b-rooms-history.test.ts (a private chat that read no room, a chat with `rooms_seen` and late
  #전체 members, a room with real hidden answers: all sent on the press; a linked file stays a link),
  tests/unit/b-send-to-room-who-can-see.test.ts, tests/unit/b-answer-share.test.ts, tests/unit/b-post-to-room.test.ts,
  tests/security/send-to-room-always-allow.test.ts, web/test/unit/share-to-room.test.tsx,
  web/test/unit/side-chat-send.test.tsx.
- **Version impact:** patch: the button sends on one press and refuses less; no migration, no API shape change (old
  request fields are accepted and ignored).
