# Team MCP browser runs: one person cannot push out another's runs; a Stop always finds its run

- Date (UTC): 2026-12-23 11:08
- Branch: `fix/remote-mcp-browser-live-caps`
- Status: done
- Where: server/src/connectors/remote-mcp/browser.ts. Why: two LOW findings of the review of #1568 (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch: fixes how the server bounds its MCP browser runs; no tool, frame or extension change

## Goal

1. The server-wide map of live MCP browser runs (cap 4096) evicted the oldest idle run of any person and dropped its
   timer, so its run.end never went out. With tasks (16 per session, 32 sessions per connection, several
   connections) one person could push other people's runs out: their windows stayed until the extension's own 10-min
   close.
2. The map from run id to its connection (`runOwner`, a FIFO capped at 16384) dropped old entries, so a Stop on an old
   but live run paused nothing.

## Scope

In:
- A per-person cap on live runs (`LIVE_RUNS_PER_PERSON` 64, far above the 8 calls a person may have running): a new
  run of a person at the cap ends that person's least recently used idle run. Server-wide full: the person with the
  most live runs gives up their least recently used idle one. An evicted run always gets its run.end (close).
- Runs move to the end of the map when used (least recently used first).
- `runOwner` lives as long as the run: set on its first call, removed when the run ends (or its connection ends); no
  FIFO cap (bounded by the live map). A Stop on any live run pauses its connection.
Out: anything else.

## Steps

1. Plan (this file).
2. `browser.ts`: eviction per person with run.end; runOwner tied to run end.
3. Tests in a new file `tests/unit/remote-mcp-browser-live-caps.test.ts`: one person flooding cannot evict another
   person's live run, the evicted run gets run.end; a Stop on an old run still pauses.
4. `changes/remote-mcp-browser-live-caps.md`.

## Decisions

none (an implementation bound; docs/decisions/20261223-remote-mcp-browser-tasks.md stays as written).

## Risks

None beyond the browser runs; no migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/remote-mcp-*.test.ts`, `tests/security/remote-mcp-*.test.ts`.

## Result

Built as planned. The caps are one object `LIVE_RUNS` ({ perPerson: 64, all: 4096 }) so tests lower them. Past
`all`, the person giving up a run is the one with the most idle runs.
