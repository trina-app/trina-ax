# Trina in Chrome: a finished session gives its window up in 15 s; actions wait for the page, never a fixed sleep

- Date: 2026-11-29
- Status: accepted
- Supersedes: the run rules (slots) of docs/decisions/20261129-chrome-bench-root-causes.md
- Branch: perf/chrome-mcp-speed (the 30-task Online-Mind2Web benchmark after #779: Trina in Chrome 21/30, slowest
  median 80 s; plan docs/AGENTS/plan/20261129-0526-chrome-mcp-speed.md)

- **Ask:** be the fastest of the four browser tools and at least as successful as Aside: free a run's slot as soon as
  its call returns, raise the cap, remove waste per step.
- **Rule (runs):** the extension keeps 8 task windows (was 4). A new run takes a finished run's window (`run.end`) at
  once, else the window of the run idle longest past 15 s (was 60 s; never one with a call running or starting), else
  waits up to 45 s. A session thinking between two steps keeps its page; a finished Claude Code session (it never
  says) gives its window up after 15 s. A run whose window went that way is told on its next call to open the page
  again. The
  server's `RUNS_PER_CONNECTION` (6, was 3) counts the connection's runs with a call running in that profile, not the
  runs used in the last minute. The MCP idle end (`run.end` after 60 s, close after 120 s) stays, for the windows.
- **Rule (settling):** no fixed sleep after a call. Reads and screenshots return at once. After an action (click,
  keys, typing, form value, scroll) the extension waits for a load it started (DOMContentLoaded), then until the page
  waits for no request younger than 3 s and its DOM has not changed for 250 ms, 1.5 s at most, and says the new address
  when the page moved. navigate returns at DOMContentLoaded plus the same quiet (2.5 s at most) or the load event,
  whichever is first. `wait` ends once the page has loaded and has not changed for a second.
- **Rule (bot checks):** a page titled like a bot check ("Just a moment...", "Checking your browser") is given up to
  25 s to let the browser through by itself; the answer says whether it did. The AI is told not to click it.
- **Why:** of 2170 s the browser took in the 30 runs, 816 s were wait steps the AI added after clicks (it could not
  tell when a page was done) and 410 s were "profile busy" waits behind finished sessions; every call also slept
  150 ms (a scroll 400 ms). With the rules above a six-task pilot took 15–50 s a task instead of 18–197 s.
- **Benchmark environment:** the Trina lane's Chromium, started by Playwright, reported `navigator.webdriver = true`;
  a person's own Chrome never does, and with it Cloudflare kept BoardGameGeek and Fandom on their check page. The lane
  now starts without the automation switch, as Playwright MCP's lane does. Not a product change.
- **Left out:** the key guard still reads the page before and after a picture (now ~10 ms a read locally); carrying
  the read in the picture's own answer would save a round trip to a remote server, later.
- **Tests:** tests/e2e/chrome-speed.test.ts (the real extension: an action waits for its search results and says the
  new address, wait ends early, a bot check page is waited out, no fixed delay on reads, many sessions at once and back
  to back never busy); tests/unit/chrome-ext-stop.test.ts, remote-mcp-browser.test.ts.
- **Version impact:** server patch; extension minor (0.4.1 → 0.5.0).
