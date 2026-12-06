# What an action changed on the page, and waiting until it settles: measure what we have, then fix only what the numbers show

- Date (UTC): 2026-12-06 06:01
- Branch: `feat/chrome-agent-skill-and-page-change` (shared with
  [20261206-0600-chrome-agent-skill](20261206-0600-chrome-agent-skill.md))
- Status: done
- Where: `chrome-extension/src/tools.ts`, `chrome-extension/src/outline.ts` (the extension's browser tools, used by the
  team MCP and the local MCP alike), the benchmark folder. Why: the page reading and waiting live there.
- Version impact: **none** for step B0 (a benchmark run and its write-up). **patch** for B1 if it is built (a tool result
  says more; no new tool, input or permission). No chrome release from this branch (0.12.8 is in store review); it goes
  with the next one.

## Goal

The owner's idea, borrowed from Aside's snapshot `{tree, diff}`: after a click, typing or navigate, return what changed
on the page instead of "clicked"; wait until the page settles instead of a fixed 1.5 s; keep hidden menus out of the
outline. Then prove with the same benchmark whether it helps.

## What already exists (read first: the benchmark README and decision 20261129-chrome-bench-root-causes)

All three asks were found on the 2026-11-29 diagnosis set and are **already on `dev`**:

| Ask | Where it is | PR / decision |
|---|---|---|
| Return the page change after an action | `tools.ts` `pageAfter` + `outline.ts`: an action that changed the page ends with "The page is now <url> — <title>" and the outline; on the same document as the last outline only the changed lines under their unchanged parents ("no change" when none); a new document gets the whole outline with banner/nav/footer the session already saw folded to one line; 16 000 characters at most, main content first | #794, #810 (`docs/decisions/20261129-browser-outline-delta.md`); measured −30 % cost on the diagnosis set |
| Wait until the page settles, not a fixed 1.5 s | `tools.ts` `settle` / `quiet`: the requests the action started (≤ 5 s), then no DOM mutation for 250 ms and no request under 3 s old; caps 1.5 s for an action (pages with tickers never settle), 4 s after a navigation's DOM ready, 15 s for a load. 1.5 s is now a **cap**, not a delay | #794, a66b934b52, 739dfe82bc |
| Keep hidden menus out | `desktop/src/main/pane/page-script.js` `shownAs`: display:none, `hidden`, closed `<details>`, aria-hidden without a box are gone; visibility:hidden skipped but visible children kept (Playwright's rules) | #794 (`docs/decisions/20261129-browser-page-outline.md`) |

So this plan does **not** rebuild them. The open facts: the final (held-out) set was **never re-run after #810**, and
the local MCP lane (Claude Code/Codex through `chrome-extension/local/`) was **never benchmarked** at all (11-29 used the
team MCP on the QA server).

## Steps

### B0 — measure today's `dev` (no product code)

1. Pin the setup: `dev` at one SHA (written down), extension built from it, local program built from it. The model:
   `claude -p --model <full Sonnet model id>` (11-29 used the alias `sonnet` and did not record the id; the id is taken
   from the stream-json `init` event and written in the results). Judges as before (Opus + Sonnet, both must say
   success, `judge.py`), with their ids recorded too.
2. Check `sha256(tasks.json)` = `e398be55…` (DRAW.txt) before the run.
3. Lanes, all started at the same moment, 3 tasks at once each, same order, as on 11-29:
   - **trina-local**: the local MCP (`~/.trina-chrome/bin/trina-chrome mcp`), real Google Chrome, a throwaway profile
     with all sites allowed in that profile (as the team lane's QA profile had).
   - **trina-team**: the team MCP on qa.trina.app (the 11-29 lane, for continuity).
   - **aside** and **playwright**: controls run the same hour (sites change; a model alias may have moved), so we compare
     with today's controls, not with 11-29's numbers.
   ego lite is left out (it did not run properly on this Mac on 11-29).
4. `run_cc.py` gains a `trina-local` lane and records per task: model id, wall time, tokens (input incl. cache, output),
   cost, tool calls, tool errors, and three new counters from the tool results: actions answered with a change list,
   with a whole outline, and how often `settle` hit its cap (B1's first candidate needs that number; read from a debug
   line the extension adds to its own log only in the benchmark build — or, if that needs product code, from the
   tool-call timing: a result arriving ≥ 1.5 s after the call is counted as "capped").
5. Write `docs/benchmarks/chrome-online-mind2web-20261206/` (README, results JSON, the script diff), linked from the
   11-29 README's "Cost after PR #810" section ("final set re-run: …").

### B1 — only what B0 shows (candidates, each built only if its gate is met)

Failures are read on the **diagnosis set** only (the final set's per-task failures are not opened for fixing, as on
11-29). Candidates, smallest first:

1. **Say when the page had not settled.** `settle` ignores `quiet()`'s `false`. When the cap was hit, the result
   gains "(the page was still changing after 1.5 s: read_page again if what you expected is not there)". Gate: B0 shows
   capped actions in ≥ 10 % of actions and failures on the diagnosis set where the agent acted on a stale outline.
2. **A change list across a same-site navigation that keeps most of the page** (Aside returns a diff there too). Today
   a new document gets the whole outline, chrome folded. Gate: whole outlines after navigations are ≥ 40 % of
   tool-result tokens in B0.
3. **Hidden menus still leaking** (an off-screen `transform`/`left:-9999px` menu, an `inert` panel, a zero-size
   `overflow:hidden` dropdown). Gate: at least two diagnosis-set outlines show such a menu; added to
   `tests/fixtures/public-pages` as saved pages first.

If no gate is met, B1 is dropped and the plan's result says "already done; measured".

## Measuring a win (B1 against B0)

- **Arms, same day, same hour:** A = `dev` at the pinned SHA, B = this branch, both on the local lane in two separate
  Chrome instances, started together; **two runs per arm** (the diagnosis set swung 24 → 18 between two runs of one
  build on 11-29, so one run proves nothing). Optional arm C = A with the Skill tool and the other plan's skill allowed,
  to check the skill does not hurt.
- **Measured:** success (both judges), median wall time on the tasks both arms solved, total tokens and cost over 40
  tasks, tool calls per task, tool errors.
- **Claimed only if real:**
  - success: B ahead of A in **both** paired runs by more than A's own run-to-run gap; otherwise "the same level".
  - time and tokens: per-task paired difference on tasks both solved, B lower in both runs, median ≥ 10 % and a sign
    test p < 0.05; otherwise "no measurable change".
  - No per-site or per-task tuning (rule from 11-29: no code names a site or a task); the final set is touched once per
    arm-run; its sha256 checked before each.

## Files

- B0: `docs/benchmarks/chrome-online-mind2web-20261129/scripts/run_cc.py` (`trina-local` lane, model id, counters),
  `scripts/aggregate.py` (paired stats), new `docs/benchmarks/chrome-online-mind2web-20261206/`. No product code.
- B1 (if built): `chrome-extension/src/tools.ts` (`settle` returns whether it settled; the one sentence),
  `chrome-extension/src/outline.ts` (candidate 2), `desktop/src/main/pane/page-script.js` (candidate 3),
  `changes/chrome-page-settle.md`, a decision only if candidate 2 changes the outline rules.
- Not touched: `worker.ts`, `popup.*`, `pair.*`, `welcome*.ts` (the welcome-tab branch), `shipped.json`.

## Tests

- B1 unit: `tests/unit/chrome-ext-outline.test.ts` (candidate 2: a same-site page with the same banner and a new main
  gives a change list; a different site gives the whole outline), a settle test with a fake page that never stops
  changing (the sentence appears) and one that settles (it does not); saved pages under `tests/fixtures/public-pages`
  for candidate 3.
- `tests/e2e/chrome-bench-fixes.test.ts` (real extension) still green; `bun run typecheck`, `bun run test:unit`,
  `bun run check:prepush`.

## Per-OS checks

The changed code is the extension's (the same on every system). The benchmark runs on this Mac (Chrome); B1, if built,
gets one smoke run of the local lane on the Windows QA PC and in a Linux container (5 tasks of the diagnosis set, same
counts as on the Mac within noise) — no new platform code.

## Risks

- **Run cost and time:** 4 lanes × 40 tasks ≈ 1.5 h for B0; B1 adds 2 arms × 2 runs. Runs on our Claude subscription
  (memory: QA uses our subscription), Sonnet only.
- **Sites drift:** 11-29's tasks may now fail for everyone (gone pages, new bot checks); today's controls show that.
- **Held-out wear:** each look at the final set uses it up a little; we only read totals there.
- **Shared Mac:** benchmark Chrome windows run in their own instances and never use the person's profiles or the
  shared phone.

## Not doing

- No rebuild of the change list, settle or hidden-element rules (already on `dev`).
- No fixed delays, no per-site rules, no new tool or tool input.
- No "better than Aside" claim from n = 40 unless the gate above is met; README wording stays "the same level" otherwise.
- No chrome release, no README benchmark chart change until B0's numbers are in and reviewed.

## Result

- **B0** ([chrome-online-mind2web-20261206](../../benchmarks/chrome-online-mind2web-20261206/README.md), dev
  `c6c4af4c61`, `claude-sonnet-5-5`, real Chrome): Aside 22/40, Trina local (new lane) 19/40, Playwright MCP 18/40; median
  time on all 40 44 s / 72 s / 48 s; cost $5.90 / $9.97 / $10.26. Every lane fell 8–10 tasks against 11-29 (sites, model id).
  The team lane was skipped (no QA team token on the Mac). Counter (b): 93 % of the local lane's result text was whole
  outlines and **0 change lists**: the local MCP sent a new `turnId` per call, and the extension keys its outline memory by
  run and turn, so #810 never reached the local lane. Counter (a) (late answers) is only a proxy and gated nothing.
- **B1** (gate 2 met in an unplanned way: the cause was the turn, not navigations): the local MCP now has one `turnId` per
  session, as the team MCP (`chrome-extension/local/src/mcp.ts`). Measured A (dev) against B (branch) in two paired rounds:
  change lists appear (about 10 % of result text, whole outlines 93 % → 74 %), total tokens −22 % / −18 % and cost −20 % /
  −24 %, but by the rule written before the run there is **no measurable change** in success (18/16, 23/19 against A's own
  gap of 5), time (−3 to −4 %, n.s.) or per-task tokens (14 % and 4 %, no sign test p < 0.05); round 2 used more tool calls
  (p = 0.02). Kept as a parity fix (it also stops the session's last-tab memory from growing one entry per call), not
  claimed as a win. Candidates 1 and 3 were not built (no gate met).
- Version impact: patch (the local program's MCP results are shorter; no new tool or permission).
