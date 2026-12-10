# Messages sent during an answer wait on the server, on every device, and the server sends them

- Date: 2026-12-07
- Status: accepted
- Supersedes: the storage part of [Messages typed during an answer wait and go when it ends](../DECISIONS.md#messages-typed-during-an-answer-wait-and-go-when-it-ends-featchat-continuity-2026-10-30)
  ("The queue lives in the browser, not on the server", "Kept in localStorage", "Limit: per device"); the order
  mechanism of [20261118-shared-chat-queued-sends](20261118-shared-chat-queued-sends.md) (places said by browsers; its
  rules stay); the browser-side mark of [20261129-cancel-sends-queued](20261129-cancel-sends-queued.md) (its rule stays)
- Branch: feat/server-send-queue (the owner, 2026-12-07: background work and steering; plan
  [20261207-0147-background-work-and-steer](../AGENTS/plan/20261207-0147-background-work-and-steer.md), PR 2)

- **Ask:** a message typed during an answer should reach the AI like Claude Code's queued input, from any device. It
  waited in one browser's storage: a message queued on the phone was not on the desktop and went only when the phone
  app ran again, and in shared chats two browsers raced at the answer's end (the server kept places in memory that the
  browsers had to keep saying). This is also the base the steering work needs (D3 of the plan).
- **Rule:** the waiting messages are kept by the server (`chat_queued_messages`, `chat_queued_state`, migration 482),
  per person and chat, and the server sends them when the answer ends, as one message (the browser's `combine`, moved
  to `server/src/chat/send-queue.ts`: texts joined by a blank line, attachments together, at most 100 attachments and
  200,000 characters; the rest wait for the next answer; messages under another `lead` go in the next one). The send
  goes through the same code as `POST /api/chats/:id/messages` (ownership, attachments, budget, engine, shared-chat
  checks, attach copies), as the person, with the clientMessageId `<first id>.<count>`.
- **Routes** (`shared/src/api/chats.ts`): `GET/POST /api/chats/:id/queued`, `PATCH/DELETE /api/chats/:id/queued/:itemId`,
  `POST …/queued/send-now`, `PUT …/queued/editing`, `POST …/queued/stop-sends`. A POST while nothing runs and nobody waits
  ahead is sent at once.
- **Kept:**
  - At most 10 waiting per person and chat (409 `queue_full`); edit and take back.
  - **An answer of mine that stopped or failed pauses my queue** ("Send now"); someone else's does not. A chat that
    went on meanwhile turns that pause into `away`; my own new turn (an Edit or a Regenerate, which stop the answer
    without sending them, 20261129) takes the pause off, so they go after that answer.
  - **Stop sends them** (20261129): the web calls `queued/stop-sends` before Stop; when that answer has stopped they go at
    once, also after the end was unconfirmed for a while (the server tries again when the chat is free).
  - **Editing holds them:** while I edit one (`PUT …/queued/editing`, said every 30 s, forgotten after 90 s), none of mine goes.
  - **`askerTyped`:** a message queued while my own answer runs and waits on a card ends that card's wait, as a send
    does (`ChatRuntime.askerTyped`).
  - **Shared chats, first queued first sent:** people are ordered by when they started waiting; a send moves the
    sender to the back while more of theirs wait. A send that reaches `POST /messages` while someone else waits
    unpaused is refused 409 `shared_chat_next`, naming nobody (the web then queues it).
- **One send, one message:** before a send goes, the server writes down its clientMessageId and the messages it takes
  (`sending_id`, `sending_ids`). A send tried again (a restart between the turn and the rows' removal, a busy chat) is the
  same message under the same id, so the server's repeated-id answer makes no second one, and a message added since goes
  after it. Meanwhile those messages cannot be edited or taken back: 409 `queue_sending` with plain words ("This message
  is being sent right now …"); the others can.
- **Refusals that will not pass by themselves** (the chat turned confidential, a file a shared chat cannot take, a
  budget, a file no longer there) pause the queue with the reason instead of being tried every few seconds; it stays
  paused when the cause is gone (a chat no longer confidential) until the person presses Send now. Only an answer still
  running or ending, or someone else first, is tried again.
- **Privacy:** what waits is only ever sent to its author: the `chat.queue` event goes to the author's sessions only,
  and `GET` returns only mine. The others in a shared chat see `Chat.shared.waiting`, how many other people wait, as
  before: never names, text or files. The server stores the attachments it resolved itself, never the client's copy.
- **Clean-up:** waiting messages are deleted with the chat (trash, purge), when the person is disabled or removed
  (`stopUserTurns`), and when they stop seeing the chat (`stopUserTurnsIn`); a chat that is no longer shared keeps only
  its creator's. A send that fails for a reason that will not pass (access, budget, a file no longer there) pauses the
  queue with `error` and its reason; a lost chat removes it.
- **Moving from the browser:** on first load the web uploads each stored queue (`upload: true`), then clears it. The
  server dedupes by id (two devices uploading the same queue make one copy) and holds every upload (`held`), also next to
  messages that go by themselves: an old stored message never sends by itself, only with Send now (the queue shows
  `away` while only held ones are left). Uploads may bring up to 50 in all; the person's own messages keep their 10. A
  stored message whose files are refused goes again without them; one the server will never take (any other 400, a
  computer file in a shared chat, a full queue) is dropped, and the person is told once that some could not be
  restored, so a stored queue never loops on every load.
- **Old pages, one release:** `PUT /api/chats/:id/waiting` and the 409 `shared_chat_next` stay for pages loaded before
  this release (open tabs, the phone's web view): their places still order sends, and they count in
  `Chat.shared.waiting`. The next minor release removes them (the route then answers 409 `reload`).
- **Left out:** delivery into the running answer (PR 4 of the plan); an item edited on two devices at once keeps the
  last save.
- **Tests:** tests/unit/send-queue-server.test.ts, tests/unit/b-shared-waiting.test.ts (legacy places),
  tests/security (queued text of one person never reaches another), web/test/unit/send-queue.test.ts,
  web/test/e2e/send-queue.spec.ts (two devices; a paused upload).
- **Version impact:** minor (messages typed during an answer now follow the person to every device; new routes).
