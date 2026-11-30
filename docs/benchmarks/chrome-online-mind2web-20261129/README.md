# Browser tools on Online-Mind2Web, 2026-11-29

How we compared [Trina AX in Chrome](../../../chrome-extension/README.md) with three other browser tools an AI can drive,
and everything you need to check or repeat it. Summary and chart: the extension's README, section "Benchmarks".

![Success of four browser tools on 40 unseen Online-Mind2Web tasks](charts/success-en.svg)

![Median seconds per task on the 14 tasks all four solved](charts/speed-en.svg)

Charts: drawn by [charts/make.py](charts/make.py) from the result files; `@2x.png` copies sit next to each SVG.

## What was measured

- **Tasks:** 40 real-website tasks from the public benchmark [Online-Mind2Web](https://huggingface.co/datasets/osunlp/Online-Mind2Web)
  (11 easy, 18 medium, 11 hard; 29 sites). List: [results/final-tasks.json](results/final-tasks.json).
- **Tools (lanes):**
  - Trina AX in Chrome: the Trina AX MCP connector with "Use my browser profiles", extension 0.6.0 built from `dev`
    (`0486fc46f`), on our QA server, in a Chromium profile.
  - Aside: `aside mcp --incognito` (its REPL tool).
  - [Playwright MCP](https://github.com/microsoft/playwright-mcp) 0.0.41, isolated Chrome ([scripts/pw-config.json](scripts/pw-config.json)).
  - ego lite: its own CLI, a fresh empty profile.
- **The same for all four:** Claude Code (`claude -p --model sonnet`, Claude Sonnet), the same prompt
  ([scripts/prompt.txt](scripts/prompt.txt)), only that lane's browser tools allowed, 10 minutes per task, all four lanes
  started at the same moment with 3 tasks at once each, in the same order. `navigator.webdriver` was checked to be
  `false` in every lane.
- **Judging:** two judges, Claude Opus and Claude Sonnet, each reads the task, the agent's tool calls and results, and
  its final answer, and lists the task's key points first (the WebJudge method of Online-Mind2Web,
  [scripts/judge.py](scripts/judge.py)). A task counts as solved only when **both** say success. They agreed on 39–40
  of 40 tasks in every lane.
- **Cost:** what Claude Code reports per run (`total_cost_usd`, API prices), summed over the 40 tasks.

## Results (final set, 40 tasks)

| Tool | Solved (both judges) | Easy | Medium | Hard | Median time, 14 tasks all solved | Median time, all 40 | Cost |
|---|---|---|---|---|---|---|---|
| Aside | **30/40** | 9/11 | 16/18 | 5/11 | 58.7 s | 71.0 s | $11.29 |
| Trina AX in Chrome (published run) | 29/40 | 9/11 | 16/18 | 4/11 | **42.9 s** | 66.6 s | $11.64 |
| Playwright MCP 0.0.41 | 28/40 | 8/11 | 16/18 | 4/11 | 51.8 s | **64.0 s** | $14.06 |
| ego lite | 15/40 | 9/11 | 5/18 | 1/11 | 257.1 s | 486.2 s | $2.96 |

Per task, with each judge's reason: [results/final-results.json](results/final-results.json).

**Re-run, 2026-11-30.** Our team re-ran the same 40 tasks (seed `om2w-diag-final-20261129`) on a dev build on another
computer, with the same judges. Trina AX in Chrome solved **30/40**, tied with Aside (30); the median time on the 14
tasks all four solved stayed 42.9 s. We have no result file for this re-run, so the table above, the cost and every
per-task file are from the published run of 2026-11-29 (29/40). The charts show 30 for Trina and say so in their note.

## Cost after PR #810 (diagnosis set)

The final run above was before PR #810 (an action on the same page now returns only what changed). We measured #810 on
the **diagnosis set** (40 other tasks, other sites), two runs before and two after, both judges:

| Trina AX in Chrome, diagnosis set | Run 1 | Run 2 | Mean cost |
|---|---|---|---|
| Before #810 | 24/40, $9.18 | 18/40, $8.82 | $9.00 |
| After #810 | 22/40, $6.25 | 18/40, $6.37 | **$6.31 (−30%)** |

Success is the same within run-to-run noise (that day some sites failed for everyone: a DNS error and regional or bot
blocks). On the same set Aside cost $8.52 in its one run (30/40; [results/diagnosis-results-before-810.json](results/diagnosis-results-before-810.json)).
That file is the first, separate run of all four tools on the diagnosis set (Trina there: 27/40, $7.50, an older build);
the four before/after runs in the table are the ones in PR #810.
We have not re-run the final set after #810.

## How we kept it honest

1. **The first numbers were too good, so we threw them away.** On our first 30-task set Trina went from 10/30 to 24/30,
   ahead of Aside (23). But we had fixed Trina while looking at those same 30 tasks, and the last re-run was Trina alone.
   On 40 new tasks, all four tools at the same time, Trina came **last** (21/40; Playwright 28, Aside 26, ego 23).
   Files: [results/first-30-summary.txt](results/first-30-summary.txt) (`trina` = before the fixes, `trina-v3` = the
   24/30) and [results/unseen-40-results.json](results/unseen-40-results.json).
2. **Find causes on one set, measure on another.** From the 100 tasks left we drew two site-disjoint sets with a fixed
   seed ([scripts/draw.py](scripts/draw.py)): a diagnosis set to look at, and a final set nobody opened. The final set's
   sha256 was written down before any change ([results/DRAW.txt](results/DRAW.txt)) and checked again before the run.
3. **What we found and fixed** on the diagnosis set: the AI got about 8 times less page text than with Playwright MCP
   (our count of tool-result text over the 40 tasks: 0.64 M characters against 5.2 M; an action answered "clicked"
   without showing the page), the page outline was full of hidden menus, actions waited
   only 1.5 s for results, and a secret-key detector hid public pages. Fixes: PRs #794, #796 and #797. No code names a site
   or a task.
4. **Then one run on the untouched final set:** 29/40, next to Aside (30) and Playwright MCP (28). A re-run by our team on
   2026-11-30 (dev build, same tasks and judges) gave 30/40, tied with Aside.

## Read with care

- **n = 40.** A gap of 1–2 tasks is noise. The honest reading is "the same level as Aside and Playwright MCP" (tied with Aside at 30 in the re-run), not
  "better".
- **ego lite did not run properly on our Mac:** 18 timeouts and 135 tool errors, an hour later than the other lanes.
  Its numbers describe our setup that day, not ego's real performance.
- **Aside says it reaches 99%** (297/300 Online-Mind2Web tasks) on its own setup (its own agent, with GPT-5.5) ([blog](https://aside.com/blog/how-we-built-the-sota-browser-agent-that-outperforms-fable), [benchmark repo](https://github.com/at-inc/aside-benchmarks)). That is a different agent, model and judge, so it
  cannot be compared with these numbers. Here every tool got the same model and prompt.
- All four tools failed the same 10 tasks, mostly site blocks and very strict filters. Sites blocked by a bot check
  (judges' count): Trina 4, Aside 4, ego 4, Playwright 6.
- The Trina lane used Chromium (Chrome for Testing), not Google Chrome.

## Background work: four tasks at once, your screen untouched

Separate test, two real Chrome profiles on a Mac, four tasks at once (21 browser calls each), while a helper sampled the
mouse and the frontmost app ([results/background-parallel-summary.json](results/background-parallel-summary.json)):

- one task alone: 20.6 s; four at once: 20.6 s for all four (one after another would be about 82 s);
- the mouse pointer: 401 samples, never moved; the frontmost app: 207 samples, Finder the whole time;
- the tab the person had open in each profile: never lost or gained focus, no visibility change.

## Repeat it

You need Claude Code, Python 3, a Trina AX team with the MCP connector and a linked browser profile, and the other
tools you want to compare.

1. Put [scripts/](scripts/) in a folder with `tasks.json` (copy `results/final-tasks.json`) and an empty `cwd/` folder.
2. Trina lane: copy `trina-mcp.example.json` to `trina-mcp.json` with your team's address and a token (or set
   `TRINA_MCP_CFG` to such a file). Never commit it. Aside lane: set your profile id in `aside-mcp.json` and save the
   output of Aside's own REPL guide as `aside-repl-guide.md`. ego lane: a wrapper `bin/ego-bench` that starts ego's CLI,
   and ego's usage guide as `ego-guide-bench.md`. (Their guides are their own and are not copied here.)
3. `python3 run_all.py` runs all four lanes at once (`run_cc.py <lane> all --par 3` runs one).
4. `python3 judge.py claude trina aside ego playwright` and `python3 judge.py sonnet …` (Opus and Sonnet), then
   `python3 aggregate.py` writes `results.json`.

`draw.py` shows how the two sets were drawn; it reads Online-Mind2Web as one folder per task with a `result.json`
(`task_id`, `level`, `task`, `website`).

Online-Mind2Web is by the OSU NLP Group (CC BY 4.0); the 40 task texts in `final-tasks.json` are theirs.
