# Claude Code and Codex attach files from this computer through Trina AX in Chrome

- Date (UTC): 2026-12-09 08:36
- Branch: `feat/chrome-local-file-upload`
- Status: done
- Where: `chrome-extension/` (extension and `local/` helper), `shared/src/chrome-local.ts`. Why: the local MCP helper
  leaves out `file_upload`, so "attach ~/Downloads/quote.pdf to this email" cannot be done from Claude Code or Codex.
- Version impact: minor (extension and helper, `chrome-v` release): a new tool and a new local frame; nothing removed.

## Goal

Claude Code and Codex (the standalone local MCP of Trina AX in Chrome) can put files of this computer into a page's
file field, file picker or drop area, like the team engine's `file_upload` does with team files.

## Scope

In:
- The local MCP lists `file_upload` with `paths` (1 to 20 absolute paths, `~` allowed) plus the team tool's
  `ref` / `coordinate` / `how` / `tabId` and `profile`.
- The MCP process (the AI app's own child, so exactly what Claude Code itself may read) opens each path, requires a
  regular file, caps the total at 25 MB (the extension's CHROME_UPLOAD_MAX_BYTES, moved to shared), and hashes it.
- The bytes go to the extension in `local.file` frames of 512 KiB (native messaging takes at most 1 MB per message),
  keyed by a random one-time ticket in the team ticket's format; the helper relays them only for the session that
  owns the ticket. The extension reassembles them (size, order and memory caps, a 2-minute expiry), and the call is
  the usual `file_upload` with `files: [{ ticket, name, size, sha256 }]`: the existing `upload()` takes the bytes from
  the staged store instead of the team server, checks size and sha256, and goes on through the shared `uploadBy()`.
- Protocol: CHROME_LOCAL_PROTOCOL 2, MIN stays 1 (every other frame is unchanged). The helper tells sessions the
  extension's protocol; the MCP refuses with a plain message when the extension (or a still-running older helper)
  is too old, never sending a call that would hang or fetch from a team server.
- Same site rules as every other page action in the local engine; no new card. The result names the files and site.
- Skill text, the standalone decision (tool list), docs/CONNECTIONS.md row, `changes/`.
- Extension minor bump (`bun run chrome:bump minor`). Not `native/chrome-local/helper.json` (after the release).

Out: the team engine and the server (unchanged), folders, more than 25 MB per call.

## Steps

1. Shared: CHROME_UPLOAD_MAX_BYTES, chunk size, `local.file` frame, protocol 2.
2. Helper: `upload.ts` (read, check, hash, chunk), MCP tool + protocol checks, host relay with ownership.
3. Extension: staged store in local.ts, `upload()` local branch.
4. Unit tests; a real-Chrome e2e (throwaway profile, input and chooser pages, a 2.5 MB file).
5. Docs, skill text, changes, bump; check:prepush; PR into dev.

## Decisions

`docs/decisions/20261209-chrome-local-file-upload.md`. Changes the "Left out: file_upload" line of
[20261201-chrome-standalone-local-mcp](../../decisions/20261201-chrome-standalone-local-mcp.md).

## Risks

- Reading files: done in the AI app's own MCP process (same rights as the app); the Chrome-started helper never opens
  a path, so a page or a session cannot make it read files Chrome would be asked about (macOS privacy prompts).
- Memory in the extension's worker: at most 25 MB per ticket, 4 tickets, 2 minutes.
- Version skew: covered by the protocol checks above.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-local-*.test.ts` and the new unit test,
`tests/e2e/chrome-standalone-upload.test.ts` on this Mac (real Chrome).

## Result

Built as planned. Differences: pieces are 576 KiB (a multiple of 3, so no base64 padding inside a file) and the
extension keeps up to 40 tickets / 50 MB (a call may have 20 files). The safety line now also names "attach a file".
Real Chrome e2e: a 2.5 MB file (5 pieces) into a file field and through a button's picker, the page's sha256 matches.

Security review fixes (same PR): staged files last the whole call (6 min) plus a minute, swept every 30 s, dropped when
their session closes (`local.fileDrop`); a call may name only its own session's tickets; reads stop one byte past the
size; the page must keep its origin; Windows device paths and names are refused. The e2e also passes on Linux
(Playwright's Chromium under Xvfb in Docker, arm64).
