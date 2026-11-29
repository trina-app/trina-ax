# Finished browser runs free their slot; the key guard hides spans, never a page; an allowed site resumes the batch

- Date: 2026-11-29
- Status: accepted
- Supersedes: none
- Branch: fix/chrome-bench-root-causes (a 30-task Online-Mind2Web benchmark, same model and judges: Trina in Chrome
  10/30 against Aside 23, Playwright MCP 21, ego lite 19; plan docs/AGENTS/plan/20261129-0226-chrome-bench-root-causes.md)

- **Ask:** fix the three root causes the benchmark logs show (250 of 330 tool errors were "profile is busy"; two
  public pages were taken as key screens; every first "allow" ended the step batch), and re-check the bot checks.
- **Rule (runs):** a run's work ending is told to the extension (server frame `run.end { runId, close }`). An MCP
  session's run is finished after 60 s without a call (`close: false`: it frees its slot, its page stays for a session
  that only paused) and ends after 120 s (`MCP_RUN_IDLE`), or at once on `DELETE /mcp` with its session id;
  `close: true` lets its tabs go and closes its window, without a stop (no hold, no `run.stopped`). A chat answer that
  finished sends `close: false`: the run stops counting against the profile's four runs but keeps its window for the
  next message. The extension counts only live runs (a call running or one in the last 60 s, not finished); a new run
  takes a finished or idle run's window first, else waits up to 45 s, then says busy. An ended MCP run no longer counts
  against `RUNS_PER_CONNECTION`. An older extension ignores `run.end` and still yields idle windows after 60 s.
- **Rule (key guard):** a value in a hidden form field (read_page's `type=hidden` line) is hidden but never makes the
  page a key screen: it is not on screen, and nearly every public page has one (a form's CSRF token). After a batch
  without a script whose page turns out to be a key screen, only its pictures are left out; its texts stay, masked as a
  key screen's. A script's output is still left out whole. Real key pages (a provider-shaped key anywhere, a hidden
  field included, or a labelled generated value in a visible field, "shown only once") are key screens as before (docs/decisions archive
  20261124-browser-key-guard). Regression set: tests/fixtures/public-pages (saved Cookpad search and StubHub home,
  scripts removed, form values replaced).
- **Rule (asks):** only refused and unanswered asks count toward the hourly limit of 30 (Rule A: an allowed ask is the
  person's own decision). After an allow, a batch goes on from the step that needed the site in the same call
  (server/src/realtime/browser-batch.ts), in-app and over MCP, with every step's result in one answer, numbered as sent.
- **Why:** Claude Code sends no DELETE when it exits (checked 2026-11-29), so only an idle end frees a finished session;
  the cap of four was right, holding it with finished runs was not.
- **Bot checks:** BoardGameGeek showed Cloudflare's "Verify you are human" to Playwright's Chromium and to Google Chrome
  started by Playwright, with and without the extension, and to the extension driving the page; Fandom loaded in all of
  them. So the check is not the extension's CDP use, and nothing there changed.
- **Tests:** tests/unit/page-keys.test.ts, browser-batch-resume.test.ts, remote-mcp-browser.test.ts, chrome-link.test.ts,
  chrome-ext-stop.test.ts; tests/e2e/chrome-bench-fixes.test.ts (the real extension).
- **Version impact:** patch (fixes; extension 0.3.4 → 0.3.5).
