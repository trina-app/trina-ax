# Sub-agents read the person's rooms and the files shared with them, exactly as the main AI does

- Date: 2026-11-29
- Status: accepted
- Supersedes: the "main AI's own tools" list of [Sub-agents](../DECISIONS.md#sub-agents-featsubagents-2026-10-30) for
  `rooms`, `room_read`, `room_file` and `shared_with_me` (the rest of that decision stands)
- Branch: fix/subagent-read-rooms-files (the owner, self-limit audit item H; plan
  [20261129-1305-subagent-read-tools](../AGENTS/plan/20261129-1305-subagent-read-tools.md))

- **Ask:** sub-agents the AI starts to split work could not read the person's team chat rooms or the files teammates
  shared with them, while the main AI could. Like Claude Code, where sub-agents get the parent's read tools, give them
  the same read tools the parent turn has, with exactly the parent's permissions and never more.
- **Rule:** `rooms`, `room_read`, `room_file` and `shared_with_me` are no longer in `PARENT_ONLY_TOOLS`
  (`server/src/chat/subagents.ts`). The two definitions are built from the turn's own tool list, so a sub-agent has
  them only when its turn does: never in a confidential chat, a draft, a template or restricted run, a question from
  Slack or a scheduled run that lacks them; a guest's turn gives a guest's room tools (only the group chat they were
  invited to); a project's shared chat gives the project-room tools; a shared chat keeps the read card. Both helpers
  (general-purpose and the read-only Explore) get them.
- **Same person, same gates.** A sub-agent's call runs on the turn's one TurnExec and tool connection: the same
  `livePrincipal` check, the same member rows (a room the person is not in is "no room"), the chat marked as having
  read rooms (every later change by the main AI or any helper waits for the room card), the read scope, the outside
  mark, the shared chat's read card, the audit line that names no room or person. Nothing new reaches the person's
  view; a helper only saves the main AI a turn.
- **Steps.** A sub-agent's call patches no step by tool name (`TurnExec.patchToolStep` is the main AI's first-in,
  first-out queue): its room step keeps the label from its input, and a call refused on the read card leaves the main
  AI's steps alone (`step: false`, as `read` already did).
- **Left as they are:** `save_room_file`, `post_to_room` and every other write or share; `chat_file` (a sub-agent's
  file view has no chat place); `my_folders`, `who_can_open` and `looking_at` (they hang a card or buttons on their
  step, or are about the person's own screen); the browser and browsing history.
- Tests: `tests/unit/subagents.test.ts`, `tests/unit/b-chat-rooms.test.ts` ("a sub-agent reads rooms as the person"),
  `tests/unit/b-shared-with-me-tool.test.ts`, `tests/unit/limits-audit2-small.test.ts`.
- Version impact: patch (sub-agents use tools the turn already has; no UI, setting, migration or API change).
