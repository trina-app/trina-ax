# Claude Code and Codex attach files of this computer through Trina AX in Chrome (`file_upload`, protocol 2)

- Date: 2026-12-09
- Status: accepted
- Supersedes: none (changes the "Left out: `file_upload`" line of
  [20261201-chrome-standalone-local-mcp](20261201-chrome-standalone-local-mcp.md))
- Branch: feat/chrome-local-file-upload (the owner, 2026-12-09: "of course do it"; plan
  [20261209-0836-chrome-local-file-upload](../AGENTS/plan/20261209-0836-chrome-local-file-upload.md))

- **Ask:** the local MCP helper of Trina AX in Chrome (Claude Code, Codex, the Claude app) left out `file_upload`,
  because the team version fetches a team-server ticket. "Attach ~/Downloads/quote.pdf to this email" could not be
  done.
- **Rule, the tool:** the local MCP lists `file_upload` with `paths` (1 to 20, absolute, `~/` the person's home; a
  relative path is refused because the MCP server's folder is not the one the AI works in) and the team tool's `ref`,
  `coordinate`, `how`, `tabId`, plus `profile`. Not in `browser_batch` (as the team's).
- **Rule, who reads the files:** the MCP process, which the AI app starts as its own child, so it reads exactly what the
  app may read already (owner rule: local-app connectors are no stricter than the tool). The helper Chrome starts never
  opens a path: a session cannot make it read anything, and on a Mac no privacy prompt is attributed to the browser.
  On Windows, device paths (`\\.\`, `\\?\`) and device names (CON, NUL, COM1, … with any extension) are refused before
  anything is opened; a full path there is a drive's or a share's. Each path is opened without blocking and checked with
  `fstat`: regular files only (a folder, device, pipe or socket
  is refused with a plain sentence), all of them together at most 25 MB (`CHROME_UPLOAD_MAX_BYTES`, now in
  `shared/src/chrome-local.ts`; the extension's own cap, as they cross into the page as base64), a file that changed
  size while read is refused (it is read to at most one byte past its size, so a file that says 0 bytes but streams on,
  as under /proc, is refused rather than read without end). Nothing reaches the browser when any file fails.
- **Rule, the bytes:** native messaging takes at most 1 MB per message from a helper, so each file goes as `local.file`
  frames (helper → extension) of 576 KiB (768 KiB of base64; a multiple of 3, so no padding inside a file) under a
  random one-time ticket in the team ticket's format, in order, before the call. The helper passes a piece only in the
  shape the extension takes and only for the session that started that ticket (at most 40 open tickets per session),
  and a `file_upload` call only when every ticket it names is the calling session's; it keeps the owner until that
  call passes. A session that closes with tickets no call took: the helper sends `local.fileDrop` and the extension
  forgets them at once. Nothing passes while the profile is turned off.
  The extension (`chrome-extension/src/local-files.ts`) puts the pieces together in memory: a piece out of order or past
  the size drops the file, at most 40 tickets and 50 MB at once (oldest first), kept for the whole call's time
  (`CHROME_LOCAL_CALL_MS`, 6 minutes, which may hold several 3-minute site questions) and a minute more, swept every
  30 seconds while any is kept, all dropped when the port closes. The call is the usual `file_upload` with `files: [{ ticket, name, size, sha256 }]`: in a standalone call
  `upload()` takes the file once from that store instead of the team server, checks size and sha256, and goes on through
  the same `uploadBy()` (file field, taken-over picker, drop): no page-side code is copied.
- **Rule, sites:** the page must still be the origin (scheme, host and port) the call started on when the files go in
  (also for team files: an https page that moved to http on the same host gets nothing). The same per-site rules as every other page action of the local engine (the call needs the page's
  site allowed in that profile; no new card). The result names the files and the site ("Attached 1 file to
  mail.example.com (quote.pdf) through the page's file field."). The skill and the tool description say: only files
  the user asked for or clearly meant, the page's own button sends, sending needs the user's OK; the safety line now
  names "attach a file" among what a page must never make the AI do.
- **Rule, versions:** `CHROME_LOCAL_PROTOCOL` 2, `CHROME_LOCAL_MIN_PROTOCOL` stays 1: every other frame is protocol
  1's, so a side of 1 still meets a side of 2 and nothing else changes. The helper's hello to a session now carries the
  extension's protocol (`extProtocol`). Before reading any file, the MCP refuses with a plain sentence when the helper
  serving the profile is older (still running from before an update: "quit and reopen that browser") or the extension
  is older ("update it": chrome://extensions › Update, or wait for the browser). An older helper lists no
  `file_upload` at all. A new helper never sends an old extension a call it would misread (an old extension would have
  tried a team server with the ticket).
- **Why:** the person's own AI app already reads these files; asking again in the browser would be stricter than the
  tool. Reading in the app's own process keeps the Chrome-started helper a relay that never opens files by name.
  Tickets in the team format let the extension keep one `file_upload` input and one upload path.
- **Left out:** folders, more than 25 MB per call, the team engine and the server (unchanged).
- **Tests:** `tests/unit/chrome-local-upload.test.ts` (paths, regular files, the cap, pieces and reassembly with the
  sha check, the helper's ticket ownership, the older-side messages, the helper and MCP with a fake extension);
  `tests/e2e/chrome-standalone-upload.test.ts` (real Chrome, throwaway profile and HOME: a 2.5 MB file through the MCP
  into a file field and through a button's file picker; the page's own sha256 of what it received is the file's).
- **Version impact:** minor (extension and helper 0.15.0, one `chrome-v` release). The desktop app's pin
  (`native/chrome-local/helper.json`) moves after that release is published.
