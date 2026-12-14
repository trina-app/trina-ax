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
- **Not changed:** post_to_room's explicit-ask rule (the floor). The project-chat share, Slack's "Post to channel",
  Send to Slack and the people/groups share followed the same day (below).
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

## The project-chat share and Slack's "Post to channel" (2026-12-10, later)

- **Ask:** the owner OK'd the same rule for the two paths that still ran the hidden-answers check (with its broad
  'unseen' fallback) and a sources confirm. Branch: feat/share-project-slack-just-sends.
- **Project share** (`POST /api/chats/:id/share`, "프로젝트 멤버와 공유"): no `share_hidden` refusal, no warning about what
  the chat used (memories, files, personal accounts, places, rooms) and no confirm because of it. One plain question
  stays for the title menu (`ask`): sharing a chat cannot be undone and there is no Undo, so "Share this chat so N
  people can see it?" with the line that the whole conversation shows. Its key binds the project and its people only
  (a yes to 3 people is no yes for 30). The confirm response has no `check` any more. What the chat used is still
  worked out, only for the record of who each earlier answer was shown to (`shared_answer_reads`; old room answers
  hidden from someone now mark the record "not all known", so a later member does not get those answers by default).
  Kept: the creator only, a team project, no confidential chat or safe operations, no scheduled run's chat, not busy,
  the room-send budget, the audit row `chat.share`.
- **Slack "Post to channel":** the press posts. No notice naming places not everyone can see, no *Post anyway* /
  *Cancel*, no `postHidden` refusal; `postCheck` and later post-check.ts itself are gone. Kept: the asker's own linked Slack
  account, posted once, the chat not deleted, Slack Connect asked again at the press, the stored-secret redactor on the
  text, never a confidential conversation, the audit row `slack.posted` (the channel only). The buttons of a notice an
  older build left in Slack still work: *Post anyway* posts (its key is ignored), *Cancel* shows the answer again.
- **Removed:** the Slack text keys `postCheck`, `postHidden`, `postAnyway`, `postCancel` and the `place*` words of the
  notice; the web keys `share.who.project` and Send to Slack's warning keys (`slackSend.hidden`, `.anyway`, `.warn*`,
  `.own.*`, `.otherPlaces`); the server key `chatShareHidden`; the warning in the project share dialog (components/chat/ShareChat.tsx).
- **Send to Slack** (integrations/slack/send.ts, #1331) and **the Share dialog with people and groups**
  (chat/people-share.ts): the same rule, OK'd the same day. Send to Slack sends on 보내기: no
  `slack_hidden` refusal, no warning naming places, no "Send anyway" (`SlackSendResult` is `sent` only; an older app's
  `confirmKey` is ignored); a confidential chat is still refused (now checked with `confidentialChat` after the card, so
  a chat I cannot see stays a 404); its audit row lost `confirmed`. `integrations/slack/post-check.ts` is deleted. The
  people/groups share no longer refuses with `share_hidden` (`chatShareHidden` removed); its in-place warning and key
  ("Share in one press") are unchanged, and hidden room answers mark the record "not all known".
- **Tests:** tests/unit/b-share-existing-chat.test.ts (every case shares on the press, the record and audit counts,
  hidden room answers, the question and its key), tests/unit/c-slack.test.ts ("Post to channel" posts on the press, an
  older notice's buttons, Slack Connect, confidential, hidden room answers), web/test/unit/share-chat-count.test.tsx,
  web/test/e2e/share-existing-chat.spec.ts, tests/unit/c-slack-send.test.ts, tests/security/slack-share-card.test.ts,
  tests/unit/b-share-chat-people.test.ts (old room answers hidden from someone new: saved, record x).
- **Version impact:** patch: two share paths stop refusing and warning; no migration; the project share's confirm no
  longer carries `check` (the web app is served by the same server).

## The Share dialog with people and groups: one press, also while an answer runs (2026-12-10, evening)

- **Ask:** the owner, with a screenshot of the dialog adding the group "leads 추가 부서 · 5명": "뭔가 ux가 좀 이상한데?
  공유 눌러도 저게 나오니깐?". It showed "아직 이 채팅을 확인하지 못했어요. 공유하기 전에 무엇이 공개되는지 보여 드릴게요."
  (the preview had failed: the chat had an answer running) and, in red, "답변이 아직 진행 중이에요. 끝난 뒤에 공유해
  주세요."; the press only refused. Branch: fix/people-share-just-shares.
- **Rule:** 공유 (저장 on a chat already shared) saves at once. The dialog asks no preview, shows no pending line, no
  warning about what the chat used and no list of those answers; `PUT /api/chats/:id/audience` needs no key for adds
  (an older app's key is ignored). The toast has **Undo** (the people as they were before that save, in one save) beside
  **Copy link**; Stop sharing's Undo is the same one save.
- **A running answer:** no `chat_busy` refusal for adds. The answer goes on; the people added get the rest of it live
  (TurnExec.forgetLiveViewers starts the live copy for a turn whose chat became shared) and the whole chat when they
  open it. That turn keeps no engine session once the chat is shared (its instructions held the creator's private
  memories; stashSession drops it, as the share itself drops the stash), and its answer is "not all known" in the record
  (what it reads after the share is not in it), so people added later do not get it by default. That running answer
  still finishes with what it started with: the creator's private reads and memories of before the share, and the
  people just added see that remainder of it live. A change of the chat
  between the check and the save (a new message) is still refused with `chat_busy` (one save, one state).
- **Files:** "Share the files too" lists the files from `GET …/audience` (now also before the first share), unticked
  until its owner ticks it; the save carries that list's key (or a preview's), and a changed list is shown again. The
  default tick of QA TC-v1d-02 is gone with the check that justified it; the "files I attached will be visible" line
  of the security review of #976 is gone with the preview (the note says added people see the whole chat).
- **Kept:** the creator only, guests never added, side-chat and project rules, safe operations / confidential stop,
  redaction of the live text, the record and its "not all known", audit rows, notices. The side chat's room share
  (SideChatShareDialog) still shows its preview but its save needs no key either; the preview endpoint stays for it.
- **Removed:** the dialog's preview, warning, widening list and phone draft (WideningDraftHost no longer reopens a chat's
  dialog); web keys `share.grey.checking`, `share.grey.failed`, `share.again`, `chat.shareFiles.private`; the ASKS row
  `dialog.chat.people`. Added `chat.share.undone`.
- **Tests:** tests/unit/b-share-chat-people.test.ts (no key; a running answer: saved, live, record x, no session kept),
  tests/unit/b-chat-files.test.ts, tests/unit/b-chat-project-ask-access.test.ts (an access request's Share approves at
  once), web/test/unit/chat-share-dialog.test.tsx, web/test/e2e/share-chat-people.spec.ts.
- **Version impact:** patch: one press for the people/groups share; no migration; adds no longer answer `confirm`.
