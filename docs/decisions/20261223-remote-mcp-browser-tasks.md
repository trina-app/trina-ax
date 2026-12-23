# The team MCP's browser tools take a task: one run per task, as the local MCP

- Date: 2026-12-23
- Status: accepted
- Supersedes: none (extends [20261223-chrome-runs-per-task.md](20261223-chrome-runs-per-task.md) to the team server's
  MCP, its "Left out")
- Branch: fix/remote-mcp-browser-tasks

- **Ask:** agents working at once through Trina AX's MCP on the team server (Claude Code's sub-agents, the Claude
  app's chats) share one Mcp-Session-Id, so they shared one run: one tab group, one "tab this turn used last", one
  call queue. One agent's `navigate` without a tabId moved another's page. Give them what #1565 gave the local MCP.
- **Rule:**
  - Every browser tool of the team MCP (not `list_browser_profiles`, `connect_browser_profile` or
    `search_browser_history`) takes an optional `task`. A run is (connection, Mcp-Session-Id or none, task): calls
    without `task` are the session's own run as before (its id derived from the connection and session,
    `runIdOf`); each task is a run of its own with a random id (`mcp:` + 80 random bits), never derived from what the
    client sends. Each has its own window and tab group in each profile it uses, its own turn (the tab a call without
    tabId acts on), its own queue (a task's calls go one at a time; other tasks do not wait for them), its own idle
    end (finished a minute after its last call, closed after two; no timer while one of its calls runs) and its title
    `<app> · <task>`.
  - The name: control, zero-width, bidi and line-separator characters go, whitespace folds, at most 40 characters,
    matched without case (the local MCP's `taskOf`, the same rule; a test keeps them equal). It is never passed to the
    tool, nor inside a batch's steps.
  - A session has at most 16 live tasks (a window, or a call queued or running) and remembers at most 256 task names;
    a task that comes back keeps its run id; past 256 the name used longest ago that is not live is forgotten.
  - DELETE /mcp with a session id ends that connection's runs of that session: its own and every task's.
  - A Stop the person presses on any run of a connection, a task's too, pauses that connection (B-44, unchanged).
  - Calls without an Mcp-Session-Id are one run per connection (the grant: one person, one OAuth client, its token
    chain), as before: never one run for two connections or two people. Tested now.
  - Tasks keep the agents of one session apart in the browser; they are not a security boundary between them. The
    boundary is the connection (the bearer token's grant) and the person: a run id belongs to one grant, and a call
    reaches only its person's own profiles.
- **Why:** the same as the local MCP's (20261223-chrome-runs-per-task.md): the client sends no agent id, so the agent
  has to name its task. Random ids for tasks, so that nothing a client sends can name another run.
- **Left out:** no extension or local program change: run ids are opaque to the extension (the `mcp:` prefix is kept).
- **Tests:** `tests/unit/remote-mcp-browser-tasks.test.ts` (a run per task, parallel tasks, caps, name cleaning, idle
  end during a call), `tests/security/remote-mcp-browser-tasks.test.ts` (different people, different OAuth clients of
  one person, different sessions of one connection, a task named as another run's id, calls without a session id).
- **Version impact:** patch: an optional argument on the team MCP's tools; no protocol frame changes.
