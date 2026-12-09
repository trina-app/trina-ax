# Chrome local: no 10 s wait per call for a helper that never names its profile

- Date (UTC): 2026-12-09 11:58
- Branch: `fix/chrome-local-helper-wait`
- Status: in progress
- Where: chrome-extension/local/src (mcp.ts, host.ts). Why: the local helper and MCP server live there (see docs/REPOSITORY-RULES.md)
- Version impact: patch (chrome-v): a bug fix in the local helper and MCP server, no new feature or protocol change

## Goal

On the Windows QA laptop (2026-12-09) every local MCP tool call of "Trina AX in Chrome" from Claude Code or Codex took
10-12 s, an instant refusal too (Mac: 1-1000 ms). In 2 of 5 fresh runs Chrome had a second helper that announced its
pipe but never learned its profile; one stayed alive about 8 minutes after Chrome closed. `LocalMcp.pick()` waited the
full 10 s whenever any announced helper had no profile yet, even with a named helper ready, so every call waited.

## Scope

In:
1. `pick()`: no wait when a usable named helper answers the call (the one named, or the default). Wait (bounded) only
   when no helper answers yet; a helper that stays unnamed past one timeout is given up and remembered, so later calls
   never wait for it again.
2. `hello()` in host.ts: when the profile lookup gives up, the helper removes its run-folder entry and stops listening
   (the native port stays for the extension's own frames: setup, connect all, uninstall).
3. A helper whose port is gone exits: find why one survives stdin EOF on Windows and make it exit (Mac and Linux too).

Out: the extension side (why a second helper starts at all) unless the cause is found there.

## Steps

1. Plan (this file).
2. pick() rewrite with an unnamed-since map and a given-up set.
3. host.ts give-up: unlist; exit guaranteed in end().
4. Exit on stdin end/close/error and stdout error; a watchdog if Windows does not deliver EOF.
5. Unit tests; chrome-local unit tests; Mac standalone e2e; Windows check of the stdin-EOF exit if reachable.
6. `bun run chrome:bump patch`, `changes/chrome-local-helper-wait.md`.

## Decisions

none (a fix within docs/decisions/20261201-chrome-standalone-local-mcp.md).

## Risks

A helper that cannot find its profile no longer takes AI app sessions (it could not serve a call before either). No
migration, no UI text.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/chrome-local-*.test.ts, new unit tests for pick(), the
give-up and exit on stdin end; tests/e2e/chrome-standalone-upload.test.ts on the Mac.

## Result

(at the end)
