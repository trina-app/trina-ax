# Browser tools: an action returns only what changed on the page; a closed profile's pin does not block an open one

- Date (UTC): 2026-11-29 14:16
- Branch: `feat/browser-outline-delta`
- Status: done
- Where: desktop/src/main/pane/page-script.js (the outline), chrome-extension/src/outline.ts (new) and tools.ts,
  server/src/chrome/profiles.ts, server/src/connectors/remote-mcp/browser.ts (tool text). Why: since PR #794 every
  action returns the page outline (up to 16 000 characters); on the final 40-task benchmark Trina's cost went from
  $6.54 to $11.64 (Aside $11.29) at about the same success (29/40). And a site an older, now closed profile once
  allowed was refused ("open that profile") although another profile was open.
- Version impact: minor for the extension (action results carry a change list instead of the whole page), patch for
  the server (profile choice, tool text).

## Goal

The same success at a lower cost: the AI gets what it needs to check a step, not the same page again. And a browser
task runs in the profile that is open when the person did not name one.

## Scope

In:
1. After an action on the same document (a click, typing, a key, a scroll that did not load a new page), the result
   lists only the parts of the outline that changed since the last outline this session got for that tab (changed
   lines under their unchanged parent lines, how many elements are gone, the focused element). A whole new page, a
   change of more than half the page, or no earlier outline: the outline as before.
2. Navigation and site chrome seen before in the session (banner, navigation, footer subtrees identical but for refs)
   are one line with their ref (read_page ref_id lists them); their search fields stay.
3. When the outline is over the cap: dialogs and the main landmark first, then the rest in page order; what is left
   out is marked where it was.
4. Outline format: a list item, cell or heading whose text is in its children no longer repeats that text in its own
   line (like Playwright's snapshot); runs of the same unnamed leaf (star images) are one line with a count; the
   focused element is marked `focused`.
5. Profile choice: a site allowed in a profile that is closed (or no longer linked) does not block the open profile
   when the call names none; asked only when two open profiles both fit.
6. Result of docs/AGENTS/plan/20261129-0844-browser-read-verify.md filled in.

Out: changes to the key guard; the desktop pane's own action results (pane.ts) keep their format.

## Steps

1. Plan (this commit).
2. page-script.js format changes; unit tests on saved pages.
3. outline.ts (pure): session memory per run/turn/tab, delta, landmark dedupe, main-first cap; unit tests.
4. tools.ts: pageAfter and read_page use it; tool texts.
5. profiles.ts fallback; unit tests.
6. Diagnosis set only (scratchpad om2w3/diag tasks): before (current dev) and after, Trina lane, two judges.

## Decisions

docs/decisions/20261129-browser-outline-delta.md.

## Risks

- The AI acts on a ref it did not see in a delta: refs of a document stay the same, and read_page lists everything.
- A change list the AI misreads as the whole page: its first line says it is a change list.
- A memory of an outline the AI never got (a result the key guard replaced): the next change list is still right
  about the changes; read_page gives the whole page.

## Tests

`bun run typecheck`, `bun run check:prepush`, unit tests (outline, chrome-link pickProfile, remote-mcp-browser),
e2e chrome-speed with the built extension.

## Result

Diagnosis set only (40 tasks, scratchpad om2w3/diag tasks; the final set was not opened). Trina lane, Claude Sonnet,
two runs each on the same QA server and the same day, both judges (Opus and Sonnet, WebJudge) must say success:

| | Run 1 | Run 2 | Mean cost | Tool result text (run 2) |
|---|---|---|---|---|
| Before (dev, extension 0.6.0 / 0.6.1) | 24/40, $9.18 | 18/40, $8.82 | $9.00 | 3.04 M characters |
| After (this branch, 0.7.0) | 22/40, $6.25 | 18/40, $6.37 | $6.31 (−30%) | 1.72 M characters (−43%) |

- Cost is below Aside's on this set ($8.52 in its diagnosis run) in both runs.
- Success: the same within the noise (mean 21 before, 20 after; the same task flips between runs of one build in up
  to 6 of 40). On this day neither build reached the 28/40 of an earlier diagnosis run: the Virginia DMV site did not
  resolve (3 tasks), Compass and Michaels refused the browser (3 tasks), SourceForge's bot check (1 task).
- Tasks that changed across both runs were read one by one: none failed for a missing part of the page (the change
  lists held what the AI needed; e.g. a skin carousel's last click came back as 5 lines instead of 16 000 characters).
- Two runs hit a QA server restart (a dev build being installed): those tasks were run again.
- Profile fallback: a diagnosis task (American Express) had been refused in an earlier run by an older closed bench
  profile's Always; unit tests cover it now (tests/unit/chrome-link.test.ts).
