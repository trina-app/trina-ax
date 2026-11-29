# Trina in Chrome: finished runs free their slot, the key guard hides spans not pages, an allowed site resumes the batch

- Date (UTC): 2026-11-29 02:26
- Branch: `fix/chrome-bench-root-causes`
- Status: done
- Where: chrome-extension/src (runs, link), server/src/connectors/remote-mcp (browser, transport), server/src/chrome
  (links, asks), server/src/chat (tools, runtime, browser-keys), shared/src (chrome frames, page-keys). Why: a 30-task
  Online-Mind2Web benchmark (same model, same judges) put Trina in Chrome last, 10/30, against Aside 23, Playwright MCP 21
  and ego lite 19 (docs/REPOSITORY-RULES.md).
- Version impact: patch (fixes in the server and the extension; extension 0.4.0 → 0.4.1, one new server frame that an
  older extension ignores)

## Goal

Fix the three root causes the benchmark logs show, and re-check a fourth:

1. 250 of 330 tool errors were "The browser profile is busy with 4 other tasks". A finished Claude Code session keeps its
   task window up to 10 minutes: the server never tells the extension a session ended, Claude Code sends no DELETE when
   it exits, and the extension counts every window against its 4 runs.
2. The key guard took whole public pages as key screens (Cookpad search results, StubHub home): a hidden form field
   named `authenticity_token` / `x-csrf-token` holds a random value, so the page counted as a key screen, its screenshot
   was refused and the AI was told to hand over.
3. A first "allow" for a site ended the step batch ("run the remaining steps again"), so the AI had to send it again;
   asks were capped at 30 an hour whatever the answers were.
4. BoardGameGeek and Fandom showed a Cloudflare check to the benchmark's Chromium. Playwright MCP passed it with real
   Google Chrome. Re-check with real Chrome; reduce our CDP footprint only if the extension is the cause.

## Steps

1. Runs end when their work ends.
   - New server → extension frame `run.end { runId, close }`. `close: true` (an MCP session ended): the extension lets
     the run's tabs go and closes its window, as Stop does but without a stop (no hold, no `run.stopped`). `close: false`
     (a chat answer finished): the run is marked finished, so it no longer counts against the profile's runs; its window
     stays for the next message until the idle close or until a new run needs the slot. An older extension ignores the
     frame (it drops frames it cannot parse).
   - MCP: a session's run is finished after 60 s without a call (`close: false`) and ends after 120 s (`MCP_RUN_IDLE`),
     and at once on `DELETE /mcp` with its session id (clients that send it). Finished runs stop counting against
     `RUNS_PER_CONNECTION`.
   - Chats: when an answer that used a linked profile finishes, its run gets `run.end` with `close: false`.
   - Extension cap: counts only live runs (a call running, or a call within `RUN_YIELD_MS`, now 60 s, and not finished).
     A new run takes the slot of a finished or idle run first; when all four are live it waits up to 45 s for one to
     free before it says busy.
2. Key guard: a generated value next to a key word in a hidden form field (`type=hidden … (hidden)` in the outline) is
   still hidden, but never makes the page a key screen (it is not on screen; a form's CSRF token). A provider-shaped key
   there still does. After a batch without a script whose page turns out
   to be a key screen, only its pictures are left out; its texts stay, with the key-like spans hidden. Real key pages
   (a provider-shaped key, a labelled generated value in a visible field, "shown only once") stay key screens.
   Regression set: the saved Cookpad search and StubHub home pages (tests/fixtures/public-pages), scripts removed and
   token values replaced by generated ones.
3. Site asks: only refused and unanswered asks count toward `ASKS_HOUR_MAX` (Rule A: an allowed ask is the person's own
   decision). After "allow" (in-app card or MCP ask page) a batch goes on from the step that needed the site, in the
   same call, with every step's result in one answer.
4. Bot checks: run benchmark tasks 6 and 13 with real Google Chrome and the extension; compare with no extension. Change
   the extension's CDP use only if it is what the check sees.
5. Tests: unit (run.end in links/extension runs, MCP idle and DELETE, cap reclaim and wait, page-keys hidden fields and
   fixtures, guard after-batch, asks cap, batch resume in both callers); e2e with the real extension (a finished MCP
   session's window closes; the public-page fixtures are read and screenshotted without a key screen). The test harness
   server gets production's 120 s idle timeout (the benchmark's ECONNRESETs came from Bun's 10 s default).
6. Re-run the same 30-task benchmark for Trina (same model, same judges) and update the results page.

## Result

- Steps 1–5 done; rebased on #775 (allow all sites per profile: its no-ask path now resumes the batch too); extension
  0.4.0 → 0.4.1.
- Step 4: BoardGameGeek showed Cloudflare's check in every setup (Chromium and Google Chrome via Playwright, with and
  without the extension, and the extension driving the page); Fandom loaded in all. Not the extension: no CDP change.
- Checks: typecheck, check:prepush, area unit tests (476 pass), e2e with the real extension (8 pass).
- Review: six findings fixed (provider key in a hidden field still a key screen, stricter hidden-line match, idle end
  in two stages 60 s / 120 s, no fifth window from two waiting runs, evict idle entries only, last stop line). Second
  pass after the rebase: no problems.
- Step 6 (benchmark re-run) follows the merge; results on the benchmark page.
