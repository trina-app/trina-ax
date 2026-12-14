# Team server: stop the Bun crash when a client hangs up on a streamed download

- Date (UTC): 2026-12-13 14:33
- Branch: `fix/served-stream-abort-crash`
- Status: done
- Where: server/src/http, routes, team-files, connectors/remote-mcp. Why: the team server's own answers (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a crash fix with no change to what a person or an app sees

## Goal

PR #1467 fixed Bun bug oven-sh/bun#32111 (Bun 1.3.12 segfaults in `RequestContext.onAbort` when a client hangs up
while Bun.serve sends a JavaScript `ReadableStream` that waits in `pull`) in the model proxy. The team server's own
listeners send the same kind of stream: the folder-sync zip (`routes/sync.ts`), file Range answers and large files on
non-Linux servers (`team-files/download.ts` rangeStream, `team-files/stream-checked.ts` fdRangeStream) and the remote
MCP browser call's event stream (`connectors/remote-mcp/transport.ts`). A cancelled download or a closed app can then
take the whole team server down.

## Scope

In:
- One helper (`server/src/http/served-stream.ts`): a route marks the stream it answers with for its request;
  `directFetch` (http/tunnel.ts), the one place where an answer goes to Bun.serve, sends a marked stream through a Bun
  "direct" stream (the shape #1467 proved safe), reading the route's stream with a reader. The same answer read in
  JavaScript (the relay client, app.fetch in tests) keeps the route's stream: a direct stream read by a JavaScript
  reader has its pull called again and again (measured).
- Mark the four streams above.
- fdRangeStream: a hang-up during a read made the read's callback enqueue into a closed stream, an uncaught
  TypeError that ends the server (seen in the repro); guard it as rangeStream does.

Out: a Bun upgrade (root update, owner). `system/streams.ts` toWebStream feeds the age library inside the server and
is never sent by Bun.serve, so the bug cannot reach it: unchanged. The model proxy (#1467) keeps passAnswer.

## Steps

1. Standalone repro on Bun 1.3.12 for each route's stream shape, in-process clients that hang up at random.
2. Helper + marks; directFetch converts.
3. Repro before/after with run counts; loop the related unit tests; typecheck, check:prepush.

## Decisions

none

## Risks

Behaviour must stay the same: chunks flushed as they come, the route's stream cancelled when the client leaves (file
descriptors closed, the zip generator ended, the browser run aborted), a failing stream ends the answer as before.
Bun 1.3.12 has no backpressure on either kind of served stream (measured: both produce a 200 MB body at once to a
slow client), so that does not change.

## Tests

Repro counts before/after; `bun run typecheck`, `bun run check:prepush`; sync, download, remote-mcp and tunnel unit
tests looped on Bun 1.3.12; a new unit test that a marked answer goes out direct through directFetch.

## Result

Built as planned, with two changes from review: directAnswer acts only on a Bun with the bug (before 1.4.0, where
Bun applies backpressure to a plain stream and a direct stream would read a slow download ahead in full), and a loop
left through a throw still cancels the route's stream.

Repro on Bun 1.3.12 (in-process clients hanging up in the first 10 ms, every answer through the checkout's own
directFetch), 10 runs of 8 s each, origin/dev vs this branch:
- file Range of a small file (rangeStream): 10/10 crashed, 0/10 after;
- descriptor Range (fdRangeStream): 10/10 crashed (6 by the enqueue-after-cancel TypeError, 4 segfaults), 0/10 after;
- remote MCP browser event stream shape: 10/10 crashed, 0/10 after;
- the oven-sh/bun#32111 shape itself, marked: 10/10 crashed, 0/10 after;
- sync zip: 0/10 before and after. The crash only came when a stream ends within its first waiting pull (measured
  by ablation; a stream that takes three or more pulls never crashed), and a sync zip always takes several pulls. It
  is marked anyway: same shape, and no cost.
`system/streams.ts` is not served by Bun.serve (the age library reads it): unchanged.

`tests/unit/served-stream.test.ts` crashes Bun 1.3.12 3/3 with directAnswer turned off and passes 25/25 with it.
Sync, download, remote MCP and tunnel tests looped 5 times on 1.3.12: all pass except office-tunnel "the connector
token", which fails the same way on unchanged origin/dev on this Mac.
