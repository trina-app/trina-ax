# Browser tools: the outline is what the page shows, and every action's result ends with it

- Date: 2026-11-29
- Status: accepted
- Supersedes: none
- Changes: the settling rule of docs/decisions/20261129-chrome-mcp-speed.md (an action also waits for its requests)
- Branch: fix/browser-read-verify (plan docs/AGENTS/plan/20261129-0844-browser-read-verify.md; 40 held-out
  Online-Mind2Web tasks: Trina in Chrome 21/40, last of four)

- **Ask:** the AI in a person's browser answered without checking every condition the task named. Compared with
  Playwright MCP (github.com/microsoft/playwright-mcp, Apache-2.0) on the same pages, our outline listed hidden menus
  (up to 96% of its lines), so the 50 000-character cut fell before the content, and an action answered one line, so
  the AI had to ask for the page again and mostly did not.
- **Rule (outline):** `read_page` (and the page part of action results) follows the accessibility tree a person is
  shown, the way Playwright's snapshot for AI does ("aria or visible"): nothing that is display:none, `hidden`, inside
  a closed `<details>`, or aria-hidden without a box; visibility:hidden leaves the element out but not its visible
  children; a `<select>` shows its chosen option's text and keeps its options; same-origin iframes are read in place,
  another site's frame is named with its host; ARIA checked / pressed / current / value are shown; text up to 1000
  characters per node, names 250. Default depth 30. `include_hidden` lists the rest marked `(hidden)`: the server's
  key check reads the page so (a script can read a folded panel or a hidden field).
- **Rule (action results):** navigate, back/forward, and a click, key, typing, form value or scroll end with the
  page's outline (16 000 characters at most, then read_page's cut line), only for a page the person allowed; in a
  batch only after its last action. The key guard masks it like every other text.
- **Rule (waiting):** after an action the extension waits up to 5 s (Playwright MCP: 10 s) for the requests that started within 300 ms of the action, then the DOM quiet as before (1.5 s at most); a
  page's later polling does not hold it. navigate waits up to 4 s for the page to stop changing
  (was 2.5 s).
- **Rule (answers):** the in-app prompt and the MCP guide say: before answering from a website, check on the page that
  every condition the user named holds, and say which ones could not be applied (`BROWSER_VERIFY_RULE`).
- **Why not Playwright's code:** our page script runs in an isolated world of the person's Chrome through
  chrome.debugger, not in Playwright's injected script; we take its rules and its result shape, not its code.
- **Left out:** other sites' iframes (one isolated world per frame target); a changes-only page state.
