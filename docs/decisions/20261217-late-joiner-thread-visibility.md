# A thread that goes on after someone joins a group chat is theirs to see, as a whole

- Date: 2026-12-17
- Status: accepted
- Supersedes: in [그룹 대화와 방 이름](../DECISIONS.md#그룹-대화와-방-이름--group-chats-and-room-names-featgroup-rooms-2026-11-06) "Someone added sees the chat from their join on" and in [대화방 v1](../DECISIONS.md#대화방-v1--team-chat-rooms-people-to-people-featteam-rooms-2026-11-05) "A later member sees from their join on", for threads only; [스레드와 반응](../DECISIONS.md#스레드와-반응--threads-reactions-no-read-receipts-featroom-threads-2026-11-06) "A thread follows its root"
- Branch: fix/late-joiner-thread-visibility (the owner, 2026-12-17)

- **Ask:** on our team server a person was added to a group chat while a thread was going (its first message before
  their join). People then replied in that thread and @mentioned them three times. They saw nothing and got no notice;
  the sender saw the mention highlighted. The owner: "라카가 들어오고 나서 이야기한거야" (the conversation happened after
  they joined, so they should see it).
- **Rule:** in a group chat or a 1:1 (not a project's room), a thread that has any message after a member's join is
  theirs as a whole: its first message and every reply, the ones from before their join too, so the replies make sense.
  A thread with nothing after their join stays hidden, and so does the timeline before it. Team rooms, the everyone room
  and project rooms are unchanged: they show their history by their own rule (`rooms/history.ts` historyRoom: the whole
  history without the old answers hidden from a later member, once worked out; a project room from its floor, "People
  added later see messages from now on"), so their threads keep `thread_last_seq` NULL and are seen by their root's seq
  as before (`rooms/store.ts` threadsOpenIn). A later member of a team room whose history is not worked out yet gets
  nothing of an older thread from a new reply (it could hold an old answer that will be hidden from them). A group chat
  that becomes a project's room keeps what its threads had: a thread a reply had opened to someone who joined later
  stays theirs (taking it back would leave their notices, follows and replies pointing at nothing), and from then on a
  reply opens nothing more there; a later member of the project's room sees from the room's last seq at the change, so
  nothing from before it. Hidden old
  answers (room_hidden_answers), private previews, guests' places and people taken out work as before: the rule only
  decides which seq a member's start is compared with.
- **One rule, everywhere:** a thread's rows carry the seq of its newest message (`room_messages.thread_last_seq`, on the
  root and each reply, migration 713); who sees a message goes by `max(seq, thread_last_seq)` (`rooms/store.ts`
  `seenSeq`, `canSee`, `SEE_SQL`, `LIST_SQL`, `SEE_MEMBER_SQL`). So the mention's notice, Activity, the push, following
  the thread, unread counts and thread badges, the timeline and thread lists, message links and their cards, the
  composer's "someone here cannot see it" question, ⌘K search, the AI's room reading and search (and Team AX MCP
  `room_read`), read scopes and the realtime events all agree. The first message of a thread that becomes someone's
  this way goes to their windows once (`room.message`, never unread: it is from before their join).
- **Speed:** no read per message. A reply updates its thread's rows (the thread index) and the members who see the
  thread only since that reply (`room_members.threads_from_seq`, the lowest such root: where their reads start on the
  (room_id, seq) index; only ever lowered, so it can slow a read but never hide a message). A late joiner of a group
  chat of 200,000 messages reads their newest page in about 0.3 ms, as before.
- **Mentions that cannot reach someone:** a mention of a member who cannot see the message is dropped when it is sent or
  edited (`validMentions`), never stored as if delivered. After this rule a new message is seen by every member, so
  what is left is an edit that adds a name to a message from before that person's join, and a reply in the thread of an
  old answer hidden from them. Dropped rather than told to the sender: the composer already lists only people of the
  room, and the person is not told the message exists.
- **Consequences:** nobody is told that a reply opens the older messages of its thread to people who joined later: the
  person replying sees no warning, and the thread's earlier messages and files reach whoever is in the chat now. This
  follows the owner's rule (what is said in a thread after someone joins is said to them, with what it answers); no
  warning is added. A mention of someone who will not see the message is dropped without telling the sender.
- **Left out:** the typing line of a thread still shows only to those who see it already (a thread becomes someone's
  with its next message). A reply deleted after it was sent keeps the thread seen by those it reached.
- **Migration backfill:** only 1:1s and group chats that are not a project's room, and only replies for the whole room
  (an old room AI's private preview counted for nobody); a deleted reply counts, as at runtime.
- **Rollback:** both columns are additive (reader 1). An older build ignores them and goes by the root's seq (it shows
  less, never more); replies it writes leave the columns behind, which again shows less until the thread's next reply.
- **Tests:** `tests/unit/b-rooms-late-joiner-threads.test.ts` (the reported case: notice, Activity, push, follow,
  unread, thread list, link card, composer question, search, the AI; a guest; a member taken out; people outside; a
  quiet thread; mentions dropped), `b-rooms-late-joiner-history-rooms.test.ts` (the everyone room's later member before
  their history is worked out, a project room's floor, the backfill and private previews), `b-rooms-threads.test.ts`, `b-chat-rooms.test.ts`, `b-rooms-mention-index.test.ts`.
- **Version impact:** patch: a fix to who sees what in rooms; additive columns, no API change.
