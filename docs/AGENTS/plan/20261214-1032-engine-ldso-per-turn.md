# Launcher: read the engine's ELF interpreter at every turn, not once at start

- Date (UTC): 2026-12-14
- Branch: `fix/engine-ldso-per-turn`
- Status: done (PR #1496)
- Where: native/cmd/mycel-launcher (sandbox_linux.go), tests/install/g-linux-install.ts. Why: release blocker, the
  v0.52.0 release run (49262855988) failed the Linux install test on amd64 and arm64.
- Version impact: patch: a fix to the Linux engine sandbox after an update; nothing new to do, nothing removed.

## Goal

Since #1475, `mycel-ctl update` installs the kit's pinned engines and switches `app/engines/<name>/current` under the
running launcher. The launcher read each `--allow-cmd` program's ELF interpreter (PT_INTERP) once, at start, and passed
that cached value to `mycel-sandbox exec --exec-allow` at every turn. When the program `current` names changes to one
with another interpreter (the install test: a static fake engine -> the glibc Claude Code), Landlock refuses to execute
the new program's interpreter and every turn fails with `sandbox_failed: exec .../claude: permission denied`.

The owners and modes of the new engine folder and program are the installer's (server account, engine group, 750,
checked in the install test), so they are not the cause.

## Scope

- In: `turnEnv.command` (bwrap): resolve the program `current` names and read its interpreter for this turn; the start
  check of `--allow-cmd` stays (ELF, outside the agent root) and the same agent-root check runs per turn. A Go test.
  The install test: after `mycel-ctl update` installed the pinned engines, run each one's `--version` in the sandbox,
  and keep the bridge check on the fake engine (switch `current` back to it for that check, then forward again).
- Out: CI workflows (whether the merge queue runs the install test is a separate owner decision), the engine owners
  and modes in mycel-ctl (unchanged).

## Steps

1. `engineInterp(cmdPath)`: EvalSymlinks, refuse a program inside the agent root, `elfInterpreter(real)`.
2. `command()` uses it every turn; `lx.ldso` (the start cache) goes; `setupBwrap` keeps its checks.
3. Go test: a `current` link switched from a static program to a dynamic one gives the new interpreter.
4. Install test as above; run CI (workflow_dispatch, full mode) on the branch.

## Decisions

- No cache: reading the ELF program headers is a few small reads per turn, and a cache keyed by path is what went
  stale.
- Nothing opens wider: the `--exec-allow` list is still exactly the engine folder and the interpreter the engine's own
  ELF header names, as at start.

## Risks

- A per-turn error where there was none (the program became unreadable or not ELF): the turn fails with the reason,
  as a start would have.

## Tests

- `go test ./cmd/mycel-launcher/ -run Interp` on Linux (Docker), the package's full tests.
- The Linux install test (T2) on both architectures through `gh workflow run ci.yml --ref fix/engine-ldso-per-turn`.

## Result

Built as planned, plus two changes from the independent review:
- `checkAllowCmds` is the start check, separate from `setupBwrap`, and keeps nothing. The test runs it before the
  switch, so a cache that comes back fails the test.
- The interpreter must be a regular file outside the agent root. `--exec-allow` also accepts folders, so a crafted
  ELF header must not open one.

Tests: `TestTurnReadsTheEngineInterpreterAfterAnEngineSwitch` covers static to dynamic, back to static, an interpreter
that is a folder or lives in the agent root, and an engine in the agent root. The full `mycel-launcher` package passes
on Linux (Docker, Go 1.27). The T2 install test runs on the branch through workflow_dispatch; the run is in the PR.
