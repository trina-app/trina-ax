# A member's turn in a shared or project chat gets all of their own memories

- Date (UTC): 2026-12-22 04:51
- Branch: `feat/shared-chat-own-memories`
- Status: done
- Where: server/src/chat (prompt.ts, tools.ts, turn.ts, auto-memory.ts, i18n.ts). Why: the AI is
  the server's chat engine (see docs/REPOSITORY-RULES.md)
- Version impact: minor (the AI in shared and project chats now uses the asker's memories: new behaviour people see)

## Goal

The owner (2026-12-22, picked from options: "공유 채팅에서도 내 기억 전부 쓰기"). In a shared chat the owner asked Trina to
mail a quote to a customer; Trina sent it from the personal Gmail, because the owner's memory "customer quotes and
sales mail go from official@treesoop.com" never reached the AI: `promptMemories` gives a shared chat's turn only the
memories kept in that chat. The owner: "왜 기억을 못해?". From now on the asking member's turn gets all of their own
memories, as in their own chat, and the AI uses them without showing their words to the others there.

## Scope

In:
- `promptMemories`: a member's turn in a shared or project chat gets all of their own memories (same budget and cap);
  a guest's turn none; never another person's (only the asker's are ever loaded: turn.ts `memoriesForPrompt(asker)`).
- The memory block in a shared turn says: everyone here reads the answer and its steps; use a memory only where the
  request needs it, silently; never quote, list, sum up or reveal a memory or that it exists; if the asker asks what
  you remember, point to Settings › Memory.
- `sharedMemoryRule` and the chat-copy note no longer say private memories are not given here.
- `remember`/`forget` in a shared chat see all of the asker's memories (`replaces`, near duplicates, "already kept",
  `forget`). A step there shows a memory's words only when the memory was kept in this very chat
  (`memories.shared_chat_id`, its words are in the transcript): a change to, an "already kept" of, or a forget of any
  other memory shows a label with no text and carries no words on the step (so no 되돌리기 for those two: undo needs the
  words). A change made there to a memory kept elsewhere drops its mark (its new words were not shown anywhere).
- New memories kept in a shared chat keep the mark as today: it now decides only whether a step may show the words.
- Side chats, scheduled runs, Slack, templates and confidential chats: unchanged (they already get all the person's
  memories; their auto-save rule was not about this).

Out: per-viewer step filtering; undo of a forgotten private memory from a shared chat (Settings › Memory has it).

## Steps

1. Plan (this commit).
2. prompt.ts: promptMemories, memoryBlock shared wording, sharedMemoryRule, chat-copy line, comments.
3. turn.ts: load `memoriesForPrompt` for a member in a shared chat.
4. tools.ts remember/forget: all memories, text-free steps for unmarked memories; two new labels in chat/i18n.ts.
5. Decision file, changes file, tests, checks; PR into dev.

## Decisions

docs/decisions/20261222-shared-chat-own-memories.md (supersedes "What the chat sees" of
docs/decisions/20261125-auto-memory-shared-chats.md).

## Risks

Privacy: the others in the chat read the answer and the steps. Guarded by the prompt (no quoting) and by steps without
words for memories not kept in this chat. Sessions are per person in a shared chat (20261123-shared-chat-own-session),
so one asker's memory block never reaches another's session. No migration.

## Tests

bun run typecheck, bun run check:prepush, tests/unit/auto-memory*.test.ts, b-shared-chats.test.ts, prompt tests.

## Result

Built as planned. Differences: the two new step labels live in server/src/chat/i18n.ts, not shared/src/step-labels.ts
(the Chrome extension bundles that file, and a change there needs an extension version bump); the step keeps the
asker's language. `chatMemories` is gone (no reader left). docs/PERMISSIONS.md says the new rule. The memory eval got
case P2 (a private memory used where the request needs it); a local run was blocked by the engine lockdown on this Mac
(built-in Claude Code plugins), so it has no result yet.
