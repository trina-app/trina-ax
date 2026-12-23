# Trina AX in Chrome: one run per AI task, and a working run never loses its window

- Date: 2026-12-23
- Status: accepted
- Supersedes: the 15 s yield of idle runs (`RUN_YIELD_MS`, commit 739dfe82bc, "idle runs yield after 15 s")
- Branch: fix/chrome-multi-session (owner report 12-23: "한 프로필을 3개 세션이 쓰니깐 서로가 서로꺼를 뺏고 있는데?")

- **Ask:** several AI sessions use one Chrome profile at once and take each other's tabs. Each should work in its own
  window and tab group and never see, close or drive another's (as Claude in Chrome: a tab group per session).
- **Rule:**
  - A run is one AI task: a team chat, a scheduled task's run, an AI app's MCP session, or one **task** of such a
    session. Agents working at once over one MCP connection (Claude Code's sub-agents, the Claude app's chats: the
    client sends no agent id; checked with a probe server on 2026-12-23, `_meta` carries only
    `claudecode/toolUseId`) pass a `task` name on the local MCP's browser tools; each task is a run of its own (own
    window, tab group, turn, idle end, Stop). Without `task`, the session is one run, as before.
  - A run's window goes to another run only when the run is finished (its server or app said its work ended; the MCPs
    say so after a minute without a browser call), never because a working run was quiet between two steps. A new run
    waits up to `RUN_SLOT.waitMs`, then hears the profile is busy.
  - Calls of one run that need a window at once share one window.
  - In the helper, a run id belongs to the session that used it first: another session's call for it is answered with
    an error at once and never reaches the extension; its `run.end` is dropped. A session holds at most 32 runs.
  - Local AI apps hold at most 6 of the profile's 8 task windows (was 4): a team's chats are sure of 2 windows (was
    4), plus any finished run's. Chosen because a local session with a few parallel tasks needs more than 4, and a
    person rarely has more than two team chats driving their browser at the same moment; finished runs hand theirs
    over at once.
  - Runs whose transport went away (the helper's native port closed; the team link dropped, as on every deploy of the
    team server) count as finished: their windows stay, but a new run may take them at once instead of after 10 min.
  - In the helper, a run its session closed (`run.end` with close) no longer counts toward the session's 32, and a
    task that comes back keeps its run id; past 32 live runs the call says so plainly (not "another session's").
  - Calls of one run waiting for its window share the one wait for a slot: a busy profile answers them all at once.
  - Tasks keep the agents of one session apart in the browser; they are not a security boundary between them (one
    session is one app and one person). The boundary is between sessions: the helper's run ownership.
- **Why:** sub-agents of one session shared one tab group and one "tab this turn used last": one agent's `navigate`
  without a tabId moved another agent's page, `tabs_context` showed it the other's tabs. Separately, with the profile's
  windows taken, a new run took the window of any run quiet for 15 s (an AI thinks 15-60 s between steps), whose next
  call took another's in turn. Three calls at once of a run with no window opened three windows and kept the last, the
  other two windows and tabs nobody's. Nothing bound a run id to its session in the helper.
- **Left out:** the team server's MCP (`server/src/connectors/remote-mcp/browser.ts`) is one run per Mcp-Session-Id
  (sub-agents share it; calls without an id share one run per connection): the same `task` there is a follow-up.
- **Tests:** `tests/unit/chrome-multi-session.test.ts` (three sessions and three tasks of one session against the real
  helper and the extension's run code; the helper's run ownership; a full profile says busy), `chrome-ext-stop.test.ts`.
- **Version impact:** patch (extension and local program 0.20.3): no frame between the extension, the helper and the
  server changes; older extensions keep working with the newer program and the other way round.
