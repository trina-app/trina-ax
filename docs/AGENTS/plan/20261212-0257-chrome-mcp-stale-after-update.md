# A Chrome MCP session that outlived an update says so

- Date (UTC): 2026-12-12 02:57
- Branch: `fix/chrome-mcp-stale-after-update`
- Status: done
- Where: `chrome-extension/local/src/` (the local program, `trina-chrome mcp`). Why: the local program's MCP server is
  where an AI session meets <app> in Chrome (see docs/REPOSITORY-RULES.md)
- Version impact: patch: the local program tells the AI something new in a tool result; no tool, input or protocol
  changes. No bump in this PR: the local program is not in the extension zip's fingerprint (`bun run chrome:check`
  passes), so it ships with the next chrome-v release's version (docs/RELEASE-CI.md "Chrome extension releases").

## Goal

Claude Code, Codex and the Claude app start `trina-chrome mcp` once per session and keep that process for days. When
<app> in Chrome updates the program on disk, such a session still runs the old one and offers the old tools. Seen on
2026-12-09: a session started before `file_upload` existed told the user there was no upload tool and worked around it
through the clipboard (overwriting it). The user had to find `/mcp` › Reconnect on their own.

After this change a session whose program file was replaced by a newer version says so in every tool result: what was
updated, that newer tools may be missing here, and how to reconnect in the app the person uses (Claude Code: `/mcp`,
pick trina-chrome, Reconnect, or a new session; Codex and the Claude app: restart the app or start a new session).

## Scope

In:
- The MCP server remembers its program file's identity (size, modified time, file id) at start. On a tools/call it
  looks at the file again (at most once a minute; the look runs beside the call and never delays it). Only when the
  file changed does it ask the new file its version (`<program> version`, once per change, a few seconds at most).
  A newer release version than its own (`newerVersion`, skill.ts: a development build never counts as newer) adds one
  short text note at the end of every tool result from then on, including errors and an unknown tool.
- Only when this process runs from its install folder (`pathsOfProgram()` found one, and it is a compiled program):
  a copy run from elsewhere (QA, an unpacked build) is never compared with the person's own install.
- Mac, Linux (own folder or the package's /opt file, replaced by an upgrade) and Windows (setup renames the running exe
  to `.old` and puts the new one at the same path: the path's file changes, so the same check works).

Out (rejected):
- `notifications/tools/list_changed`: the client would ask this same old process for its tools again and get the same
  old list. It helps only if the process could serve the new tools, which it cannot.
- A transparent hand-off (re-exec the new program, or proxy every message to a child started from the new file, then
  send list_changed). There is no exec on Windows and Bun has none; a proxy would drop the session's state (its run,
  background window and tab group, last profile, the turn, calls in flight) and adds a second process whose failure
  in the middle of a session is worse than a clear sentence. Not simple and safe enough; the note is.
- Changing the tool list or descriptions of the old process (clients cache them; the model reads results).

## Steps

1. `stale.ts`: `programStamp()`, `StaleCheck` (throttle, the version ask through child.ts, cache per stamp),
   `staleNote(installed, running, client)`.
2. mcp.ts: `McpDeps.self` (the program file when it runs from its install folder); `call()` results get the note.
3. main.ts passes it for `mcp` only when `pathsOfProgram()` matched and the program is compiled.
4. Unit tests: the note's text per app; no note for the same or an older version, a development build, an unchanged
   file, or no `self`; the throttle; the note on an unknown tool and on an error.
5. Real check: build the program twice (an "old" one with a lower version), run the old one from a throwaway
   `<tmp>/.trina-chrome/bin/`, replace the file with the new one, call a tool over stdio, see the note.
6. `changes/chrome-mcp-stale-after-update.md`.

## Decisions

none (a small addition to docs/decisions/20261201-chrome-standalone-local-mcp.md's MCP server).

## Risks

- A spawn of the program: only after its file changed, at most once per change, with a timeout, through child.ts
  (safe working folder and PATH). A failure gives no note (never a wrong one).
- A reinstall of the same version changes the file but gives no note.
- No migration, no UI, no app languages (the note is for the AI, in English like every tool text).

## Tests

`bun run typecheck`, `bun test tests/unit/chrome-local-*.test.ts` plus the new test, `bun run check:prepush`.

## Result

Built as planned: `chrome-extension/local/src/stale.ts`, wired in mcp.ts (`McpDeps.stale`) and main.ts (only with
`pathsOfProgram()` and a compiled program). Tests: `tests/unit/chrome-local-stale.test.ts`. Real check on a Mac: an
"old" build run from a throwaway `<tmp>/.trina-chrome/bin/`, the file renamed over by a newer build: the call within the
minute had no note, the call a minute later ended with the note. PR: see the pull request that links this plan.
