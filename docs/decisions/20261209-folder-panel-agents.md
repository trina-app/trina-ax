# The folder panel shows a Local Claude Code turn's sub-agents, as T3 Code's Lineage section

- Date: 2026-12-09
- Status: accepted
- Supersedes: none (adds a block to [20261209-folder-panel-t3-content](20261209-folder-panel-t3-content.md))
- Branch: feat/folder-panel-agents (plan: [docs/AGENTS/plan/20261209-0259-folder-panel-agents.md](../AGENTS/plan/20261209-0259-folder-panel-agents.md))

- **Ask:** the owner (2026-12-09): "gas samain dan cek code t3 nya" (make it the same as T3, and check T3's code), for T3
  Code's Lineage section of its thread details card.
- **Rule, where the list comes from:** the desktop app reads it from the Local Claude Code run it started
  (`main/dev-agent.ts` sees every stream-json line; `common/sub-agents.ts`), never from the team page: each `Agent` /
  `Task` call's id (letters, digits, `_`, `-`, at most 100), its description (or its type) on one line cut at 120
  characters, the call it runs under (when that one is listed), when it started, and how it ended (its tool result: an
  error, or a result whose status is not completed, is failed; the CLI's end ends what still runs). At most 20 rows. Kept
  per chat (the newest turn's; the last 20 chats) and shown only for the chat on screen, not in the app menu's panel.
  Sub-agents of the server's own engines are left out for now (they would come from the page).
- **Rule, the look:** T3 Code's `ThreadRelationshipsControl.tsx`, `ThreadRelationshipIcon.tsx` and `AgentElapsed.tsx` at
  commit 6fdafcb2, in our tokens and words: the block comes after Git and before Claude Code sessions and Running, and is
  not drawn with none. The heading "Agents · N running" appears only while some run. Rows are 32 px: a 16 px icon with an
  8 px status dot at its lower right (running blue, done green, failed red, ringed in the card's colour), the
  description cut with an ellipsis, and the time on the right in 11 px tabular muted text (T3's compact elapsed time:
  42s, 5m, 1.5h). The time is the elapsed time while it runs, updated each second, and its duration once done; a failed
  one shows "Failed" in red. A sub-agent's own sub-agent is 26 px in. The finished ones go under "Earlier agents N",
  collapsed, with the count while folded and a chevron turned to the side (T3's "Previous agents").
- **Rule, a row's press:** the panel asks the main process (`ui:term-agent-open`), which sends the id to the team page
  (`bridge:terminal-agent-open`, `terminalChat.onAgentStepOpen`) only when the panel shows that id for the chat on
  screen and its 1-second wait is over. The page opens the folded step list and the sub-task (the step's id is the CLI's
  call id), then scrolls it into view and focuses it.
- **Rule, no Stop per agent:** T3 shows a stop square on hover; the CLI runs its sub-agents inside its one process, so
  one cannot be stopped alone. The chat's Stop stops the whole turn.
- **Why:** with Local Claude Code the work happens on this computer; seeing which sub-agents run and how long, next to
  the folder and its changes, is what T3's card gives.
- **Left out:** a hover card (model, branch); T3's "…" actions; reordering.
- **Tests:** `tests/unit/e-sub-agents.test.ts`, `tests/unit/e-desktop-dev-agent.test.ts` (the runner's onSubAgents),
  `web/test/unit/steps-agent-focus.test.tsx`, `desktop/e2e/folder-side-panel.spec.ts` (through the unpacked-only
  `MYCEL_DESKTOP_TEST_SUB_AGENTS` hook).
- **Version impact:** minor, a new panel section and a new optional bridge event; no protocol break.
