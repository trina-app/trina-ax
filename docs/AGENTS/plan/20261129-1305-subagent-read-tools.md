# Sub-agents read rooms and files shared with the person, like the main AI

- Date (UTC): 2026-11-29 13:05
- Branch: `fix/subagent-read-rooms-files`
- Status: done
- Where: Trina-ax core, `server/src/chat/`. Why: the sub-agent tool lists live there (see docs/REPOSITORY-RULES.md)
- Version impact: patch. Sub-agents get read tools the main AI already has; no new UI, setting, migration or API.

## Goal

Self-limit audit item H (owner approved): a sub-agent the AI starts to split work cannot read the person's team chat
rooms or the files teammates shared with them, while the main AI can. A task like "go through the sales room and the
files Mina shared and sum up the open quotes" fails in the helper and the main AI has to redo it. Claude Code gives its
sub-agents the parent's read tools; we do the same, with exactly the parent's permissions.

## Scope

In:
- `rooms`, `room_read`, `room_file` and `shared_with_me` leave `PARENT_ONLY_TOOLS` (chat/subagents.ts). A sub-agent gets
  them only when the parent turn has them (buildAgentDefinitions already takes the parent's list): never in a
  confidential chat, a draft, a template run, Slack, a scheduled run where the parent lacks them; a guest's turn gives
  them with the guest's limits (only their invited group chat), a project's shared chat gives the project-scoped room
  tools, a shared chat the read card.
- Both helpers (general-purpose and Explore) get them; Explore's list is READ_ONLY_TOOLS plus these four.
- The calls run on the turn's one TurnExec, so every gate is the parent's: same person (`livePrincipal`), the chat is
  marked as having read rooms (every later change by anyone in the turn waits for the room card), read scope, outside
  marks, the shared chat's read card, audit lines without room names.
- Step bookkeeping: a sub-agent's call never patches a step by tool name (patchToolStep is the main AI's FIFO): the
  room tools' step labels and the read card's "skipped" step patch only for the main AI (`step: main`, as tools.ts
  already does for `read`). `shared_with_me` drops its sub-agent refusal.
- The sub-agent prompt says room messages are other people's words (data) and to name the room in the report.

Out (unchanged): `save_room_file`, `post_to_room`, `chat_file` (no chat place in a sub-agent's file view), `my_folders`
and `who_can_open` (they put a card or buttons on their step), `looking_at`, browser history, every write and card tool.

## Steps

1. subagents.ts: drop the four from PARENT_ONLY_TOOLS; EXPLORE_TOOLS adds them; comments.
2. room-tools.ts: label() and sharedNo() take whether the call is the main AI's; rooms/room_read take `files`.
3. shared-with-me-tool.ts: no sub-agent refusal; read card with `step: main`.
4. prompt.ts: PARENT_ONLY_WORDS save_room_file wording; a room line in subagentPromptSections when it has room tools.
5. Tests: subagents.test.ts (definitions carry the tools when the turn has them, not when it lacks them), b-chat-rooms
   (a sub-agent's room_read reads as the person and marks the chat; confidential still none), b-shared-with-me-tool (a
   sub-agent lists), limits-audit2-small sentence.
6. Decision file, changes file.

## Decisions

`docs/decisions/20261129-subagent-read-tools.md`: sub-agents get the parent's read tools for rooms and shared files.
Changes the "main AI's own tools" list of [Sub-agents](../../DECISIONS.md#sub-agents-featsubagents-2026-10-30).

## Risks

- Permissions: no new path to data; same TurnExec, same person, same gates. Guests and confidential chats follow the
  parent's tool list. No migration.
- Step labels of a sub-agent's room calls show the verb and the input's room word (no title patch).

## Tests

`bun run typecheck`, `bun run check:prepush`, unit: subagents, b-subagents, b-chat-rooms, b-shared-with-me-tool,
b-project-room-ai, b-shared-chat-everything, limits-audit2-small; tests/security for rooms and sub-agents.

## Result

Built as planned. Also: the Explore description names the rooms only when the turn has them; PARENT_ONLY_WORDS calls
save_room_file "saving room files to the team folder"; docs/ASKS.md `share.read` says a sub-agent's call raises it too.
A sub-agent's room step keeps its input label (the verb alone for a bare room id). Tests: area units and shared-chat /
file-share security tests 515 pass; typecheck and check:prepush OK. PR: see the branch's pull request into dev.
