# Model proxy: stop the Bun crash when the engine hangs up mid-stream

- Date (UTC): 2026-12-13 11:18
- Branch: `fix/model-proxy-stream-abort-crash`
- Status: done
- Where: server/src/proxy. Why: the model proxy runs in the team server (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a crash fix with no change to what the engine or the person sees

## Goal

`tests/unit/b-proxy-usage-stop.test.ts` sometimes crashes Bun 1.3.12 in CI ("Segmentation fault at address
0xFFFFFFFF00000019"), which drops PRs from the `dev` merge queue. The crash trace (bun.report) is
`RequestContext.onAbort` called from `us_socket_close`: Bun.serve's abort handler when a client closes a connection
while the server streams a JavaScript `ReadableStream` whose `async pull` awaits more data. That is Bun bug
oven-sh/bun#32111 (fixed upstream by oven-sh/bun#32120, after 1.3.14). The model proxy streams every Claude and Codex
answer that way, and engines hang up mid-stream all the time (Codex after `response.completed`, every Stop), so the same
crash can take down a team server.

## Scope

In: the model proxy's two pass-through streams (`model-proxy.ts` for Claude, `codex-path.ts` for Codex) use a Bun
"direct" stream, which writes to the socket itself and does not take the crashing path. The engine's hang-up is still
read from `req.signal` (it cancels the upstream request), usage is still counted once, and the stop log line is the same.

Out: a Bun upgrade (a root update, owner decision). Other `ReadableStream` responses (file downloads, sync) are not
part of this crash; noted in the PR.

## Steps

1. Reproduce on Bun 1.3.12 with a standalone script shaped like the proxy (async pull + client aborts).
2. Try other stream shapes on the same script; keep the one that never crashes.
3. Change both proxy streams; keep the counting, alive signal and stop log.
4. Loop the test file 30+ times on Bun 1.3.12; run the proxy unit tests, typecheck and check:prepush.

## Decisions

none

## Risks

The engine must still get each chunk as it arrives (flush per chunk) and must still see the answer end. A broken
upstream stream ends the answer early, as before.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/b-proxy-usage-stop.test.ts` (looped) and the other
`tests/unit/*proxy*` tests.

## Result

Built as planned: one helper `passAnswer` (model-proxy.ts) used by both paths. On Bun 1.3.12, a standalone repro with the
proxy's shape crashed 9 of 10 runs with the old stream and 0 of 15 with the direct stream; `pipeThrough` with a
TransformStream still crashed (4 of 6). The test file passed 40 of 40 runs in a loop. An independent review found the
behaviour the same in every way an answer can end; its one fix (a throw while counting must not skip the close) is in.
PR: https://github.com/trina-app/trina-ax/pull/1467
