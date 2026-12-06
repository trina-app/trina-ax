# Browser tools on Online-Mind2Web, re-run on `dev`, 2026-12-06 (step B0)

A re-run of the [2026-11-29 benchmark](../chrome-online-mind2web-20261129/README.md) on the same 40 held-out tasks
(the "final set"), now with the **local MCP lane** (Claude Code or Codex through `chrome-extension/local/`) that was never
measured before, and with `dev` after PR #810. Measurement only: no product code was changed
(plan: `docs/AGENTS/plan/20261206-0601-chrome-page-change-measure.md`, step B0).

Per the held-out rule, only totals of the final set were read; no per-task failure was opened to look for fixes.

## What was measured

- **Build:** `dev` at `c6c4af4c61fb4c0052f7bb09f7bc69ed9dcdfe19` (merge of PR #1137, 2026-12-06 05:13 UTC). Extension and
  local program both **0.12.11**, built from that SHA (`bun chrome-extension/build.ts`,
  `bun chrome-extension/local/build.ts --only=darwin-arm64`).
- **Tasks:** the 40 final-set tasks, `sha256(tasks.json)` =
  `e398be55aa058163cb08c18e37fe0dfe3def9a2aa8065b40435a8c4f5a309c12` (checked before the run; same as in
  [DRAW.txt](../chrome-online-mind2web-20261129/results/DRAW.txt)).
- **Lanes (all started at the same moment, 3 tasks at once each, same order, 10 minutes per task):**
  - **trina-local:** `trina-chrome mcp` (stdio) from the build above, driving **real Google Chrome 158.0.8127.108** with the
    unpacked extension (dev id `mjajhjlbdnncdbjdmlncmhdpcombjjgk`, loaded over the DevTools protocol), in a throwaway
    user-data folder and a throwaway HOME, "Allow all sites in this profile" switched on in the popup. All three tasks
    of the lane shared that one Chrome profile. The extension never asked a site question during the run.
    Wiring: [scripts/chrome-local-up.ts](scripts/chrome-local-up.ts) (it follows `tests/e2e/chrome-standalone-real.test.ts`).
    The lane gives Claude Code only that MCP server (`--mcp-config`, `--strict-mcp-config`,
    `--allowedTools mcp__trina-chrome`, same disallowed tools as the 11-29 Trina lane). No real Claude, Codex or Chrome setting was written.
  - **aside:** `aside mcp --incognito` (its REPL tool), Aside CLI 2.26.1205.1252, the guide from `aside guide repl`, one
    Aside profile, incognito windows only.
  - **playwright:** [Playwright MCP](https://github.com/microsoft/playwright-mcp) **0.0.41** (still installable), isolated
    Google Chrome, [scripts/pw-config.json](../chrome-online-mind2web-20261129/scripts/pw-config.json) unchanged.
  - **Skipped:** *trina-team* (the 11-29 lane on qa.trina.app): no team MCP address and token for it exist on the Mac that
    ran this, and no account was created for it. *ego lite*: left out on purpose (it did not run properly on 11-29).
- **Claude Code and model:** `claude -p --model claude-sonnet-5-5` for every lane run (the alias `sonnet` resolved to this id
  in the stream-json `init` event on 2026-12-06; 11-29 used the alias and did not record the id). Claude subscription of this
  Mac only; every `ANTHROPIC_*` / `OPENAI_*` variable and the parent session's variables were removed from each run's
  environment. Claude Code 2.1.337.
- **Judging:** as on 11-29 ([judge.py](scripts/judge.py)): Opus judge `claude-opus-5-5` (alias `opus`) and Sonnet judge
  `claude-sonnet-5-5` (alias `sonnet`), both must say success.
- **Times:** run 2026-12-06 06:16:50Z to 06:36:58Z (20 minutes). Aggregation: [scripts/aggregate.py](scripts/aggregate.py).
- **Recorded per task** ([results/summary-*.json](results/)): model id, wall time, tokens (input incl. cache read and
  creation, output), `total_cost_usd` as Claude Code reports it, tool calls, tool errors, timed out.

## Results (final set, 40 tasks)

| Tool | Solved (both judges) | Easy | Medium | Hard | Median time, 10 tasks all three solved | Median time, all 40 | Tokens (input incl. cache / output) | Cost | Tool calls / errors |
|---|---|---|---|---|---|---|---|---|---|
| Aside | **22/40** | 5/11 | 11/18 | 6/11 | **46.4 s** | **44.3 s** | 14.82 M / 64.5 k | **$5.90** | 391 / 21 |
| Trina AX in Chrome, local lane (new) | 19/40 | 5/11 | 9/18 | 5/11 | 85.5 s | 71.9 s | 20.35 M / 68.1 k | $9.97 | 534 / 7 |
| Playwright MCP 0.0.41 | 18/40 | 6/11 | 9/18 | 3/11 | 58.6 s | 48.4 s | 21.28 M / 80.9 k | $10.26 | 428 / 44 |

- One judge alone: Opus 26 / 22 / 22 and Sonnet 24 / 22 / 19 for Aside / Trina local / Playwright. The two judges agreed on
  34, 34 and 35 of 40 tasks. Site blocks (Opus judge's count): Aside 4, Trina local 6, Playwright 5. No task timed out.
- The 10 tasks all three lanes solved are tasks 2, 8, 9, 13, 15, 16, 18, 26, 27, 33. Pairwise (tasks both solved): Trina local
  and Aside 16 tasks, median 86.5 s against 49.5 s; Trina local and Playwright 12 tasks, median 76.1 s against 52.1 s.
- Per task, with each judge's reason: [results/results.json](results/results.json).

### Against 11-29

The same tasks gave Aside 30, Trina 30 and Playwright 28 of 40 on 11-29; today 22, 19 and 18. Every lane fell by 8 to 10
tasks, so most of the drop is the sites (and a new model id), not one tool. Trina (team lane, Chromium, build before #810)
and Trina local (real Chrome, `dev` after #810) are different lanes, so 30 against 19 is not a before/after of one build.
The honest reading today: Trina local is **at the level of Playwright MCP and 3 tasks behind Aside, inside the noise of
n = 40**, and it is **clearly slower than both** (median 72 s against 44 and 48 s) and, with Playwright, about 70 % dearer than Aside.

## Counters (trina-local, totals over the 40 tasks)

Source: the stream-json tool results of the lane ([scripts/counters.py](scripts/counters.py), [results/counters.json](results/counters.json)).
Only totals, no per-task view.

**(a) Actions answered late (a proxy for "settle hit its cap").** `run_cc.py` stamps every stream event with its arrival
time; an action call is a `computer` action other than screenshot, zoom and wait, a `form_input`, or a `navigate`. Of
**302 action calls, 213 (70.5 %)** had their result arrive 1.5 s or more after the call event; 165 (54.6 %) 3 s or more;
the median was 3.45 s and the 90th percentile 18.3 s.

| Action | Calls | 1.5 s or later | Median | 90th percentile |
|---|---|---|---|---|
| `navigate` | 129 | 82.9 % | 5.9 s | 24.2 s |
| `computer` left click | 128 | 60.9 % | 2.1 s | 17.5 s |
| `computer` type | 15 | 80.0 % | 4.1 s | 7.8 s |
| `form_input` | 14 | 57.1 % | 1.8 s | 14.1 s |
| `computer` key | 8 | 87.5 % | 7.5 s | 19.6 s |
| `computer` scroll and scroll_to | 8 | 12.5 % | 0.9 s | 1.9 s |

How far to trust it: it is only a proxy. The time runs from the *assistant message event* to the *tool result event*, so it
includes the page read after the action, the MCP hop, a real page load for `navigate` (which legitimately takes seconds), and
the load of this Mac (nine Claude sessions and three browsers at once; the load average was about 37 at the start).
It cannot say which waits ended at the 1.5 s cap and which ended earlier or later for another reason. A direct count would
need a debug line in the extension (product code), which B0 did not add.

**(b) What the tool results were made of** (characters of all trina-local tool results, 3 270 730 in total):

| Kind | Results | Characters | Share |
|---|---|---|---|
| Whole outline after an action (`The page now (outline as read_page gives it …`) | 291 | 3 055 983 | **93.4 %** |
| Change list (`The page now: the same page as in the last outline …` or `… no change …`) | **0** | **0** | **0 %** |
| Other (`get_page_text` 2.9 %, `find` 2.3 %, `computer` without a page 1.0 %, the rest 0.4 %) | 201 | 214 747 | 6.6 % |

**Finding: the local lane never produced a change list.** All 291 action results that carried a page were whole outlines
(about 10 500 characters each on average). The cause is visible in the code at this SHA, no measurement needed:
`chrome-extension/src/tools.ts` keeps the session's last outline under `outlineKey(ctx) = run.id|turnId`, and the local
program gives **every tool call a new `turnId`** (`chrome-extension/local/src/mcp.ts`, `turnId: uuidv7()` in `browser()`),
so each call starts a fresh session and finds nothing to compare with. The team path uses one turn per MCP session
(`server/src/connectors/remote-mcp/browser.ts`, `turnId: sess.turn`), which is why 11-29 and the #810 measurement on the
team lane saw change lists. The −30 % cost of #810 therefore did **not** reach the local lane. The fix would be small (one
`turnId` per MCP session in the local program) but it is product code, so it is a B1 item and not part of this measurement.

## Read with care

- **n = 40.** A gap of 1 to 3 tasks (19 against 22 against 18) is noise; the lanes were run once. Run-to-run swings of 4 to 6
  tasks on one build were seen on 11-29.
- **Sites drifted** since 11-29 (all lanes fell); a model id also differs (`claude-sonnet-5-5` pinned today; 11-29 used the alias).
  Do not compare today's counts with 11-29's as if one build changed.
- **Load.** Nine Claude sessions plus Chrome, Aside and Playwright ran on one shared Mac, and the Mac was busy with other work
  at the start. Times are relative between lanes of this run, not absolute. The three Trina tasks at a time shared one Chrome
  profile (three windows of one browser), as the other lanes shared theirs.
- **Tool calls** include Claude Code's own ToolSearch calls (it loaded the MCP tools on demand: 42 in the Trina local lane).
- **Different Chrome flavours:** Trina local ran in real Google Chrome; Playwright in Google Chrome with its isolated profile
  (`channel: chrome`); Aside in its own browser.
- **Aside profile:** the Aside lane needed an incognito window open in its profile before the MCP could connect; one was opened
  through the app's File menu (File, New Incognito Window) before the run.
- **Both judges are Claude** and both read a truncated trace; they agree on 34 to 35 of 40 tasks, not all.
- The 11-29 note still holds: Aside's own 99 % figure is from a different agent, model and judge.

## Repeat it

1. Check out Trina AX at the SHA above and build: `bun install --frozen-lockfile`, `bun chrome-extension/build.ts`,
   `bun chrome-extension/local/build.ts --only=darwin-arm64`.
2. Start the browser and the local program in throwaway folders: `TRINA_AX_REPO=<checkout> bun scripts/chrome-local-up.ts <state.json> <empty folder>`.
   It prints the path of an MCP config (see [scripts/trina-local-mcp.example.json](scripts/trina-local-mcp.example.json));
   stop it by its PID when done, then delete the folders.
3. Put the 11-29 scripts, then these changed ones on top ([scripts/changes-against-20261129.diff](scripts/changes-against-20261129.diff)
   shows exactly what changed in `run_cc.py`, `run_all.py`, `judge.py`, `aggregate.py`), in a folder with `tasks.json`
   (copy `../chrome-online-mind2web-20261129/results/final-tasks.json`, check its sha256) and an empty `cwd/` that also holds `pw-config.json`.
4. `TRINA_LOCAL_CFG=<that config> BENCH_LANES=trina-local,aside,playwright python3 run_all.py`, then `python3 judge.py claude <lanes>`,
   `python3 judge.py sonnet <lanes>`, `python3 aggregate.py`, `python3 counters.py`.
   Set `BENCH_MODEL`, `JUDGE_OPUS` and `JUDGE_SONNET` to the model ids to use (defaults: the ids above).

What changed in the scripts: `run_cc.py` has the `trina-local` lane, passes the full model id, removes API-key and
parent-session variables, stamps every stream event with its arrival time (`_t`) and records the model id and the two counters;
`judge.py` passes full model ids and a clean environment; `aggregate.py` adds model ids, tokens, tool calls and the counters;
`run_all.py` takes the lane list from `BENCH_LANES`; `counters.py` and `chrome-local-up.ts` are new.

## B1: one turn per local session

B0 showed that the local program gave every tool call its own `turnId`, so no action result was ever a change list. B1 is
the fix (commit `20511e60be` on `feat/chrome-agent-skill-and-page-change`: one `turnId` per MCP session) measured the way
the plan's "Measuring a win" says. Only the trina-local lane, the same 40 final-set tasks (`sha256(tasks.json)` checked
again before each round: `e398be55…` both times).

- **Arm A:** the `dev` program of B0 (`c6c4af4c61`, 0.12.11). **Arm B:** the program from that branch, 0.12.12
  (sha256 `a58367e49913a77789e91a956bf24de308a0fa490009f457921f7e11a1bace8f`). **The extension is the same build for both**
  (0.12.11, `dev`). **Besides the `turnId`, arm B also changes the MCP `initialize` `instructions` text:** its first sentence
  is now the agent skill's "use only when a signed-in browser is needed" line. So B is "one turn per session plus new
  instructions", not the `turnId` alone.
- **How:** each arm in its own real Google Chrome 158 instance, throwaway profile and HOME, "allow all sites" on
  ([scripts/round.sh](scripts/round.sh) starts both and runs both lanes at once; 3 tasks at once per lane, so 6 Claude
  sessions). Two rounds, a fresh pair of browsers each: round 1 06:49:06Z to 07:14:42Z, round 2 07:14:52Z to 07:50:25Z.
  Arm B's install script is the same file with its expected program checksum replaced by arm B's.
- Same model (`claude-sonnet-5-5`) and judges (`claude-opus-5-5` and `claude-sonnet-5-5`, both must say success) as B0.
  Statistics: [scripts/b1.py](scripts/b1.py), [results/b1-results.json](results/b1-results.json), per-task numbers in
  `results/b1-summary-{a1,b1,a2,b2}.json` (no failure text of the final set was read).

### Claim rule (written before the numbers)

- **Success is better** only if B beats A in both rounds by more than A's own round-to-round gap (|A1 − A2|). Worse is the
  mirror image.
- **Time, tokens (and cost) are better** only if, in both rounds, B is lower on the tasks both arms solved, the per-task
  paired median reduction is at least 10 %, and the two-sided sign test has p < 0.05. Worse is the mirror image.
- Anything else: "no measurable change".

### Results

| | A1 | B1 | A2 | B2 |
|---|---|---|---|---|
| Solved (both judges) | 18 | 16 | 23 | 19 |
| Easy / medium / hard | 3 / 11 / 4 | 4 / 10 / 2 | 7 / 11 / 5 | 4 / 11 / 4 |
| One judge: Opus / Sonnet | 21 / 20 | 20 / 18 | 25 / 24 | 21 / 20 |
| Tasks both arms solved in the round | 12 | | 17 | |
| Median time on those tasks | 83.4 s | 91.8 s | 127.4 s | 116.2 s |
| Median time, all 40 | 68.4 s | 69.1 s | 118.8 s | 115.2 s |
| Tokens, input incl. cache / output | 18.41 M / 65.9 k | 14.36 M / 66.4 k | 17.01 M / 62.9 k | 13.94 M / 66.5 k |
| Cost | $8.41 | $6.72 | $7.55 | $5.75 |
| Tool calls / tool errors | 513 / 5 | 530 / 6 | 492 / 8 | 529 / 10 |
| Whole outlines: results / share of result characters | 267 / 92.4 % | 142 / 74.6 % | 243 / 92.9 % | 136 / 73.8 % |
| Change lists: results / share of result characters | 0 / 0 % | 125 / 11.5 % | 0 / 0 % | 123 / 9.2 % |
| Actions answered 1.5 s or later (proxy) | 86.5 % | 86.0 % | 88.5 % | 90.3 % |

Paired, on the tasks both arms solved (median of (A − B) / A per task; "B lower" is the count of tasks where B is lower
than A, then the count where it is higher):

| | Round | Median reduction | B lower / higher | Sign test p |
|---|---|---|---|---|
| Time | 1 | −3.3 % | 6 / 6 | 1.0 |
| Time | 2 | −3.8 % | 7 / 10 | 0.63 |
| Tokens | 1 | 14.1 % | 9 / 3 | 0.15 |
| Tokens | 2 | 4.1 % | 10 / 7 | 0.63 |
| Cost | 1 | 23.0 % | 8 / 4 | 0.39 |
| Cost | 2 | 16.6 % | 11 / 6 | 0.33 |
| Tool calls | 1 | 0 % | 4 / 3 | 1.0 |
| Tool calls | 2 | −14.3 % | 3 / 13 | 0.02 |

### Verdict

- **Success: no measurable change.** B was 2 and 4 tasks *below* A, but A's own two runs differ by 5 tasks (18 and 23), so
  neither "better" nor "worse" is claimed. Arm B did not solve more.
- **Time: no measurable change** (the paired median is 3 to 4 % slower, with no sign-test signal).
- **Tokens and cost: no measurable change by the rule.** The totals are lower in both rounds (input incl. cache −22 % and −18 %,
  cost −20 % and −24 %), and change lists did appear (about 10 % of result characters, whole outlines down from 93 % to 74 %).
  But per task the paired reduction is under 10 % in round 2 (4.1 % for tokens) and no sign test reaches p < 0.05, so the
  rule does not let us call it a win. The totals suggest a saving of the size #810 showed on the team lane (−30 %), but this
  experiment, with 12 and 17 paired tasks, cannot show it.
- **Tool calls:** in round 2 arm B used more calls on the same tasks (13 of 16 tasks with a difference; p = 0.02), one more
  reason not to claim a general win. This was not a rule we set out to test.

### Read with care

- Round 2 was far slower than round 1 for both arms (median 119 s against 68 s for A), so time differences between rounds
  are the Mac and the sites, not the program; only the same-round A against B comparison means anything.
- n = 40, one site set, two rounds. The gap between A's two rounds (18 against 23) shows how much one build swings.
- Arm B's changed `initialize` instructions can change what the AI does (fewer or more calls), apart from the outline
  change; this run cannot tell the two apart.
- 86 to 90 % of actions still took 1.5 s or longer in both arms (a proxy, see counter (a) above). Whole outlines were still
  about three quarters of the characters in arm B, because a new page, and every first read of a page, is a whole outline.
