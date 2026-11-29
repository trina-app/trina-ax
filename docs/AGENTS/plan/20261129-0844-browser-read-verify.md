# Browser tools: the AI sees the whole visible page after each step and waits for what it asked for

- Date (UTC): 2026-11-29 08:44
- Branch: `fix/browser-read-verify`
- Status: done
- Where: desktop/src/main/pane/page-script.js (the outline both the desktop pane and the extension use),
  chrome-extension/src/tools.ts, shared/src/browser-tools.ts, server/src/chat/prompt.ts,
  server/src/connectors/remote-mcp/browser.ts. Why: on 40 held-out Online-Mind2Web tasks Trina in Chrome was last
  (21/40; Playwright MCP 28, Aside 26, ego lite 23). Its answers skipped conditions the task named, a public page
  (dblp) was withheld as a "key screen", and one bot-checked site let every lane through but ours.
- Version impact: minor for the extension (0.5.x → 0.6.0: read_page outline changes, action results carry the page),
  patch for the server (tool texts, prompt rule).

## Goal

The AI driving a person's browser (in-app or over MCP) gets the information it needs to check every condition of a
task before it answers.

Measured before any change, on the same pages loaded in the same Chrome (scratch comparison of Playwright MCP's
`browser_snapshot` with our `read_page` defaults on the 30 start pages of a new diagnosis set):
- our outline lists hidden elements (closed menus, off-screen drawers) as `(hidden)` lines: 74% of the lines on dblp,
  96% on qatarairways.com. The 50 000-character cut then falls before the content: only 47–49% of the visible words
  reach the AI on two of the first seven pages (Playwright's snapshot: 100%);
- names and paragraph text are cut at 100/200 characters, same-origin iframes are not read, a `<select>` shows its
  option value instead of the chosen text;
- a click, key or navigate returns one line ("left click at (x, y)"), so the AI must ask for the page again and often
  answers without looking (Trina lane: 5 read_page calls in 40 tasks; Playwright MCP returns the page snapshot after
  every action);
- an action waits at most 1.5 s for the page, so search results that take 2–3 s are not there yet.

## Scope

In:
1. Outline (`read_page`, and the page part of every action result) follows the accessibility tree a person sees, like
   Playwright's aria snapshot: no hidden elements (display none, `hidden`, `aria-hidden`, closed `<details>` body), the
   options of a `<select>` kept, text up to 1000 characters per node, same-origin iframes read in place (another
   site's frame is named with its address), states `checked`/`pressed`/`current`/`value` from ARIA too, a select's
   chosen option text.
2. Action results carry the page: navigate, and the last page-changing action of a call or batch (click, keys,
   typing, form value, scroll, back/forward) end with the page's outline (address, title, up to 12 000 characters,
   then a line that says how to read the rest). Only for a page the person allowed.
3. Waiting: after an action, requests the action started are waited for up to 5 s (Playwright MCP waits up to 10 s),
   then the DOM quiet as now (1.5 s at most); a navigate waits up to 4 s for the page to stop changing (was 2.5 s).
4. (Moved to its own PR, another agent: key guard redesign. Note for it: hidden form fields no longer appear in the
   outline, so CSRF tokens never reach the key check.)
5. Tool texts: read_page and the MCP guide say results end with the page outline and that the answer must be checked
   against what the page shows for every condition the task names.
6. (Moved to its own PR, another agent: real Chrome vs Chromium and the fingerprint we add.)

Out: reading other sites' iframes (needs one isolated world per frame target); a diff-only page state.

## Steps

1. page-script.js tree() and the states; unit tests on saved pages (hidden menus gone, select text, iframe).
2. tools.ts: page outline after navigate and the last changing action; settle waits for the action's requests.
3. Tool descriptions (shared/src/browser-tools.ts, remote-mcp/browser.ts).
4. Diagnosis run before, final run on an untouched set after merge (scratch, results page).

## Decisions

docs/decisions/20261129-browser-page-outline.md (outline follows the visible accessibility tree; actions return the
page; actions wait for their requests).

## Risks

- Bigger tool results (up to ~12 000 characters per action): more tokens per step; fewer steps spent asking for the
  page. Bounded.
- An element hidden by CSS that a person can still reach (a menu opened on hover) is not in the outline until it
  opens: the same as a screen reader and Playwright.
- The desktop pane gets the new outline (same page script) but not the outline after actions (its own pane.ts).
- Old extension with a new server: the guide promises outlines the old extension does not send; the store updates it.

## Tests

`bun run typecheck`, `bun run check:prepush`, unit tests: remote-mcp-browser, prompt pins; e2e chrome-speed (outline, page after actions,
waiting for a 2.5 s request) and chrome-extension with the built extension.

## Result

Merged in #794. Final run on 40 untouched Online-Mind2Web tasks (drawn before any change, opened only after the three
PRs of this round merged), Claude Sonnet driving each lane, a task counted only when both judges (Opus and Sonnet,
WebJudge method) say success:

| Lane | Success | Easy / medium / hard | Median time, tasks all four solved (14) | Median time, all | Cost |
|---|---|---|---|---|---|
| Trina in Chrome | 29/40 | 9/11 · 16/18 · 4/11 | 42.9 s | 66.6 s | $11.64 |
| Aside | 30/40 | 9/11 · 16/18 · 5/11 | 58.7 s | 71.0 s | $11.29 |
| Playwright MCP | 28/40 | 8/11 · 16/18 · 4/11 | 51.8 s | 64.0 s | $14.06 |
| ego lite | 15/40 | 9/11 · 5/18 · 1/11 | 257.1 s | 486.2 s | $2.96 |

- Success: from last (21/40 on the held-out set before this plan) to level with Aside and Playwright MCP; the judges
  agreed on 39 of 40 Trina tasks. Fastest lane on the tasks every lane solved.
- Cost: the outline after every action raised Trina's cost (held-out set before: $6.54; final: $11.64, Aside $11.29).
  Follow-up: docs/AGENTS/plan/20261129-1416-browser-outline-delta.md (a change list on the same page).
- Results page: https://claude.ai/artifact/WAgtmDaEJjNS9xcxewtT2n.
