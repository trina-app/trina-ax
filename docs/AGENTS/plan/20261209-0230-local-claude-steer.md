# A message sent while Local Claude Code works waits in the queue and goes right after, without Stop

- Date (UTC): 2026-12-09 02:30
- Branch: `feat/local-claude-steer`
- Status: done
- Where: `desktop/src/main/dev-agent.ts` (the app's runner), tests, docs. Why: the server's send queue
  (docs/decisions/20261207-server-send-queue.md) already holds a message typed during any answer; the gap is the app
  refusing the next Local Claude Code run while the last one is still ending (see docs/REPOSITORY-RULES.md).
- Version impact: patch. A Local Claude Code follow-up that was refused as "busy" now runs; no new wire, no new pane
  version.

## Goal

The owner wants Local Claude Code to feel like T3 Code: the person types the next message while a turn runs, without
pressing Stop first. Today the composer already offers "send later" for every engine, and the server queue sends the
message as the person when the answer ends. For Local Claude Code that send reaches the desktop app while the app is
still ending the last run: it waits for the server to take the run's end, writes the "after" checkpoint, and on Stop the
CLI is still being ended. The app then answers `busy` and the queued message becomes an error answer.

## Steer or queue: decided from the CLI and from T3 Code

- Claude Code 2.1.339, `-p --input-format stream-json` with stdin kept open, run in a scratch folder on Haiku:
  - a second user line written while a Bash call runs joins the same turn at the tool boundary (one `result`; the
    transcript keeps it as a `queued_command` attachment, not a user message);
  - a second user line written while the model writes its final text (with or without `priority: "next"`) does not join:
    the CLI ends the turn (`result`, `terminal_reason: completed`), then runs the line as a new turn in the same process
    (a second `system init`, a second `result`; `command_lifecycle` queued → started → completed per line).
- T3 Code steers, and needs a state machine for exactly this: pending steers by uuid, a held result while a steer is
  pending, a steer refused once the turn is closing, `aborted_streaming` segments, and it notes the CLI cannot resume at
  a steer (`apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` 1580, 5465-5534, 5970-6010, 13700-13740,
  16180-16290).
- Our turn is one question, one answer, one checkpoint pair and one Undo; the rewind cuts at the message before a turn.
  A steer that joins or not by timing would split one answer into two CLI turns or put the person's words inside an
  answer. So: **queue**. Steering stays with the planned server-engine work (plan 20261207-0147, D3).

## Scope

In:
- The app frees the chat for the next run as soon as the CLI has exited and the "after" checkpoint is written (before
  the end goes to the team), and a run call for a chat whose run is already ending (CLI exited, or Stop/the team ended
  it) waits for that end (at most 15 s) instead of answering `busy`. A run still working is `busy` as before.
- Tests: the app side (a follow-up run while the end is on its way; after Stop), the server side (a message queued
  during a Local Claude Code turn goes after it as the next Local Claude Code turn, to the same window, through the same
  checks).
- Decision file, changes note.

Out: writing a message into the running CLI (steering), a new pane version (the wire does not change).

## Steps

1. Plan (this commit).
2. `desktop/src/main/dev-agent.ts`: `ending` on the run when the CLI closed or it was stopped; a `gone` promise resolved
   in cleanup; `run()` waits for an ending run of the same chat; the chat and folder slot freed after the checkpoint.
3. Tests in `tests/unit/e-desktop-dev-agent.test.ts` and `tests/unit/b-dev-agent-turn.test.ts`.
4. Decision `docs/decisions/20261209-local-claude-steer.md`, note `changes/local-claude-steer.md`.

## Decisions

`docs/decisions/20261209-local-claude-steer.md`: a message typed during a Local Claude Code turn is queued, not steered.
Keeps [20261208-dev-mode-local-claude](../../decisions/20261208-dev-mode-local-claude.md) ("mid-turn steering … later")
and [20261208-local-claude-checkpoints](../../decisions/20261208-local-claude-checkpoints.md).

## Risks

- Security: the queued message is sent by the server through the same send as `POST /messages` (attachments, size cap,
  confidential and shared refusals, the Local Claude Code gate: own private chat, the same desktop window). Nothing
  new reaches the CLI.
- Checkpoints: each queued message is its own turn with its own before/after checkpoints and its own Undo; one run or
  Undo per folder at a time is kept (the wait ends only after the last run's checkpoint).
- Older apps: they keep answering `busy` in the race; nothing breaks that worked.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`;
`tests/unit/b-dev-agent-turn.test.ts`, `e-desktop-dev-agent`, `e-desktop-dev-checkpoints`, `b-one-always-allow`,
`b-send-queue`.

## Result

- Queue, not steer, as planned (evidence above, kept in the decision).
- The server side needed no change: a message queued during a Local Claude Code turn already went as the next one,
  from the same window, through the normal send (`tests/unit/b-dev-agent-turn.test.ts` now pins it).
- The desktop app waits (at most 15 s) for the chat's ending run instead of answering `busy`. Without the change the
  three new runner tests fail with `busy`; with it they pass.
- PR: opened into `dev` from this branch.
