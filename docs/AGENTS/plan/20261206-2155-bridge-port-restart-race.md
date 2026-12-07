# A connector program started again never loses the race for its slot port

- Date (UTC): 2026-12-06 21:55
- Branch: `fix/bridge-port-restart-race`
- Status: done
- Where: `scripts/dev-env/srt/stdio-bridge.mjs`, `tests/unit/srt-stdio.test.ts`. Why: the #1170 merge-queue run failed in
  srt-stdio (the Mac path's crash-and-restart test: EADDRINUSE on 127.0.0.1:41392) (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A fix: a program on an office-Mac team server starts again after a crash even when its port is
  still held for a moment.

## Goal

On a Mac team server the bridge listens on the run's slot port (srt-mac.mjs lets the run bind only that one, so
`--port any` is not possible there). A program started again after a crash gets the same slot back; when its port is
still held for a moment, the bridge exited at once with EADDRINUSE and the start failed. The unit test's fake picked a
random port in 41000-50000 for each run, which also meets other listeners and outgoing connections in CI.

## Scope

In: the bridge waits for a fixed port in use (EADDRINUSE), 50 ms doubling to 1 s, at most 10 s (inside the server's
30 s start), says once that it waits, and fails with the real reason after the wait; `--port any` never waits. The
fake slot keeps one free port for every run, as a real slot does. A test holds the slot's port while the program
starts again and shows the start succeeds once it is let go (it fails with the old bridge: EADDRINUSE); one tests the
wait itself.
Out: Linux (`--port any`, a port of the run's own network).

## Decisions

none

## Risks

A port held for good (not by us) delays the failure by 10 s; the error is the same.

## Tests

srt-stdio 20 times, `bun run check:prepush`.

## Result

See the PR.
