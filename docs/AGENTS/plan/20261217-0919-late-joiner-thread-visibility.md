# A thread that goes on after someone joins a group chat is theirs to see

- Date (UTC): 2026-12-17 09:19
- Branch: `fix/late-joiner-thread-visibility`
- Status: done
- Where: server/src/rooms (+ the AI's room tools, Team AX MCP, search, inbox). Why: a person added to a group chat
  is @mentioned in a thread that started before they joined and sees nothing, gets no notice (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch — a fix to who sees what in rooms; one additive column, no API change

## Goal

On our team server a person was added to a group chat while a thread was going (thread start before their join,
replies after). People then replied and @mentioned them three times: they saw nothing and got no notice, while the
sender saw the mention highlighted. The owner (2026-12-17): the conversation happened after they joined, so they should
see it.

## Scope

In: one rule, used by every place that decides who sees a room message. In a group chat or a 1:1 (not a project's
room), a thread with any message after
their join is theirs as a whole: its start and all its replies. A thread with nothing after their join, and timeline
messages from before it, stay hidden. Rooms that show the whole history are unchanged. Mentions, notices, Activity,
push, following, the paste-link card, search, unread counts, thread lists, links, previews, the AI's room tools and
Team AX MCP all go through the rule. A mention of someone who still cannot see the message is dropped at the send.

Out: no change to team rooms' hidden old answers (rooms/history.ts), guests' rules, removed members or hidden rooms.

## Steps

1. Migration: `room_messages.thread_last_seq` (the thread's newest seq, on the root and every reply; NULL for a
   message with no thread), backfilled from the replies there are, and `room_members.threads_from_seq` (where a
   member's reads start on the (room_id, seq) index when a thread from before their join is theirs). Additive
   (reader 1): an older build ignores both.
2. store.ts: `seenSeq` reads `thread_last_seq ?? seq`; `SEE_SQL` / `LIST_SQL` / `SEE_MEMBER_SQL` the same. One helper
   writes the new seq on the thread's rows when a reply is added (people's sends and apps' posts), inside the send's
   transaction; the in-memory root is updated so follow / notices of that send see it.
3. Every other place that compares `thread_root_seq` (or a reply's seq) with where a member sees from: inbox, reader,
   AI room tools, link previews: switch to the one rule.
4. validMentions: drop a mention of a member who cannot see the message being sent (a reply in a thread of an old
   answer hidden from them).
5. Decision file naming the group-chat history decision it changes; changes/<topic>.md.

## Decisions

docs/decisions/20261217-late-joiner-thread-visibility.md. Changes docs/DECISIONS.md "그룹 대화와 방 이름" (someone
added sees from their join on), "대화방 v1" ("A later member sees from their join on") and "스레드와 반응"
("A thread follows its root").

## Risks

Migration number: 492, the next in the rooms (B) range; a migration depends only on its own range and 001–099 (docs/WORKPLAN.md §4), so not 7xx. Hot paths: the rule stays one column comparison per row, no per-message query; the
cost is one UPDATE of the thread's rows per reply (index on thread_root_id). Over-sharing: only members; the rule only
ever widens to whole threads that have a message after the join.

## Tests

`bun run typecheck`, `bun run check:prepush`, rooms unit tests on Bun 1.3.12; new tests for the reported case
(notice, push, follow, link card, search, thread list, unread), a guest, a removed member, a quiet old thread.

## Result

Built as planned. One addition: without a lower bound on seq, a late joiner's newest page in a 200,000-message group
chat walked the whole room (56 ms); `room_members.threads_from_seq` (only ever lowered) gives the index its start
again (0.3 ms, as for an early member). The root of a thread that becomes someone's goes to their windows once as a
`room.message` (it sorts into the timeline by seq; never unread). Mentions of someone who cannot see the message are
dropped in `validMentions` (sends and edits). Existing tests that pinned the old rule (a later member sees none of a
thread whose root is older) were changed to the new rule; new tests in `tests/unit/b-rooms-late-joiner-threads.test.ts`.
After the security review: the rule is limited to 1:1s and group chats that are not a project's room (team, everyone
and project rooms keep their own history rule and a NULL `thread_last_seq`; a group chat that becomes a project's room
keeps what its threads had and opens nothing more), and the backfill counts only replies for the whole room in those rooms.
PR: #1529.
