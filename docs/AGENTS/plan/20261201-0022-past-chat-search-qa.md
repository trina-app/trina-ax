# search_chats QA fixes: no change card for a read, no hints that read like answers, Ask-Trina chats out of results

- Date (UTC): 2026-12-01 00:22
- Branch: `fix/past-chat-search-qa`
- Status: done
- Where: trina-ax `server/src/rooms/ai-tools.ts`, `server/src/chat/past-chats.ts`, `server/src/chat/chat-search.ts`,
  `server/src/chat/runtime.ts`, a migration. Why: QA of #872 on qa.trina.app (real AI) found three bugs in core chat
  search (see docs/REPOSITORY-RULES.md)
- Version impact: patch, bug fixes to a feature of this release (one additive column)

## Goal

QA (real AI, 2026-12-01) of [past chat search](20261130-1610-past-chat-search.md):
1. After a room search in the same answer, `search_chats` waited behind the room card ("Messages from your
   conversations … came in here, so changes are asked first … Search past chats · 인수가", an empty "What it would
   change") for about five minutes. A read changes nothing and must never wait for that card; only the shared chat's
   read card asks, with read words.
2. An English answer began with a stray "Try other variants." The tool's result spoke to the AI in imperatives ("Say
   so; offer to look in rooms or files", "Give the user each chat …"), which a model can echo as answer text.
3. A chat started from ⌘K "Ask Trina" (only its find-a-chat question) came back as a hit for later searches.

## Scope

In:
1. `search_chats` joins ROOMS_SEEN_READ_ONLY_TOOLS (it reads and changes nothing, like `rooms`, `answer_comments`,
   `shared_with_me`). The class: a test that every read tool of a turn that changes nothing (the search and list tools
   of this feature and the existing ones) is in that set.
2. The tool's result is facts only (what was found, or "No chats match …"); how to answer and when to search again
   are in PAST_CHATS_RULE (instructions), never in the result.
3. Migration 473: `chats.from_search` (0/1), set when a chat's first message came from ⌘K (`origin: 'search'`). Such a
   chat is left out of search_chats while its only question is that one; once the person goes on in it, it is a chat
   like any other. ⌘K's own chat list is unchanged.

Out: anything else in search or ⌘K.

## Steps

1. ai-tools.ts set; past-chats.ts result words; prompt.ts rule; runtime.ts marks from_search; chat-search.ts filter.
2. Tests in `tests/unit/b-past-chat-search.test.ts`: no room card after a room read; no imperative in the result;
   an Ask-Trina chat with only its question is not found, found once continued.
3. typecheck, check:prepush, tests/unit under Bun 1.3.12 (Linux Docker for the affected files).

## Decisions

Adds to docs/decisions/20261130-past-chat-search.md (a "QA fixes" line), no new file.

## Risks

Migration number: component B is 200–299 and 400–499; its highest on dev is 472, so 473 (checked against open PRs). Additive column, default 0.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/b-past-chat-search.test.ts`, the read-only tools test.

## Result

Built as planned. The PR is linked from the decision file's QA line.
