# A message typed while Local Claude Code works waits and runs right after; it is not written into the running CLI

- Date: 2026-12-09
- Status: accepted
- Supersedes: none. Keeps "mid-turn steering … (later)" of
  [20261208-dev-mode-local-claude](20261208-dev-mode-local-claude.md) and every rule of
  [20261208-local-claude-checkpoints](20261208-local-claude-checkpoints.md).
- Branch: feat/local-claude-steer. Plan:
  [20261209-0230-local-claude-steer.md](../AGENTS/plan/20261209-0230-local-claude-steer.md). The owner, 2026-12-09:
  Local Claude Code should feel like T3 Code; the person sends a message while a turn runs, without Stop first.

- **Ask:** while a Local Claude Code turn runs, the composer stays usable and a new message either joins the running
  turn (steer) or waits and runs right after it (queue), whichever the CLI does reliably.
- **Rule:**
  - The message waits in the server's send queue ([20261207-server-send-queue](20261207-server-send-queue.md)): the
    composer's "send later", shown above the box with edit and take back, at most 10. When the turn ends the server
    sends it as the person through the same send as `POST /messages`. That covers attachments, the size cap and the
    confidential and shared refusals. The Local Claude Code gate (`devAgentOff`) still applies: the person's own
    private chat, sent from the same desktop window (the queue keeps the window and the sign-in). It runs as the next
    Local Claude Code turn, resuming the same CLI session. Stop stays available; Stop sends what waits at once.
  - The desktop app frees the chat once the CLI has exited and the turn's "after" checkpoint is written. A run call for
    a chat whose last run is ending (its CLI exited, or Stop or the team ended it) waits up to 15 seconds for that end
    instead of answering `busy`. A run that still works is `busy`, as before, so there are never two at once.
  - A call that waits is known by its turn (review of #1284): a Stop of that turn during the wait is kept, and it then
    starts nothing (`stopped`); the app quitting starts nothing either. Two calls woken by one end: the chat is looked at
    again with no wait before its slot is taken, so one runs and the other is `busy`.
  - Nothing is written into a running CLI: stdin carries the one message and closes, as before.
  - **Undo:** each queued message is a turn of its own, with its own checkpoints (the next one's "before" is taken
    after the last one's "after") and its own Undo. Undo of a turn undoes it and every later turn, the queued ones
    included, and cuts the CLI back to before it, as the checkpoints decision says.
  - **Older desktop apps** keep answering `busy` when the queued turn arrives while they are still ending the last
    run. The wire does not change, so there is no new pane version.
- **Why queue, not steer** (Claude Code 2.1.339, `-p --input-format stream-json` with stdin left open, tried on Haiku in
  a scratch folder):
  - A second user line written while a Bash call runs joins the turn at the tool boundary (one `result`). The transcript
    keeps it only as a `queued_command` attachment, not as a user message.
  - Written while the model writes its final text, with or without `priority: "next"`, it does not join. The CLI ends
    the turn (`result`, `terminal_reason: completed`), then runs the line as a new turn in the same process (a second
    `system init` and `result`; `command_lifecycle` queued → started → completed per line).
  - So whether a message joins depends on timing. One turn of ours is one question, one answer, one checkpoint pair
    and one Undo, and the rewind cuts at a user message. A steer would either split one answer into two CLI turns or
    put the person's words inside an answer at a place the CLI cannot resume at.
  - T3 Code (MIT) steers with `priority: "next"`, and needs pending steers by uuid, results held while a steer is
    pending, steers refused once the turn closes, and `aborted_streaming` segments. It notes that the CLI cannot resume
    at a steer (`apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`, 1580, 5465–5534, 5970–6010,
    13700–13740, 16180–16290).
- **Left out:** steering into the running turn (with the server engine's steering work, plan
  [20261207-0147-background-work-and-steer](../AGENTS/plan/20261207-0147-background-work-and-steer.md) D3, once our
  turns can carry a message that joined mid-answer).
- **Tests:** `tests/unit/e-desktop-dev-agent.test.ts`: the next run while the last run's end is on its way, after Stop,
  and an end that never comes (busy after the wait). `tests/unit/b-dev-agent-turn.test.ts`: a message queued during a
  Local Claude Code turn runs as the next one from the same window; one taken back never runs.
- **Version impact:** patch (a queued Local Claude Code message that failed as "busy" now runs).
