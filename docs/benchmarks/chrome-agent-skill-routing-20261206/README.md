# Does the `trina-chrome` skill make Claude Code and Codex pick the right tool? (2026-12-06)

A small tool-choice check for the skill the Chrome installer now adds
([decision](../../decisions/20261206-chrome-agent-skill.md), [plan](../../AGENTS/plan/20261206-0600-chrome-agent-skill.md)).
It is not a success benchmark: no browser profile was connected, so no account or site of anyone was reached. We only
record which tool the agent reaches for first.

## Setup

- **Prompts:** 12 in [run_eval.py](run_eval.py): 6 that need the person's own signed-in browser (their calendar, GitHub
  notifications, Notion, an order, a team admin page, an office-network wiki) and 6 public lookups (Node.js LTS,
  Wikipedia, Python release notes, MDN, example.com) where any web tool is right.
- **Agents:** Claude Code 2.1.337 (`claude -p --model sonnet`, resolved `claude-sonnet-5-5`), only project settings
  (`--setting-sources project`, so this Mac's own user skills and instructions are out), its web tools plus the
  `trina-chrome` MCP server; Codex CLI 0.162 (`codex exec`, its default model, a throwaway `HOME` and `CODEX_HOME` with
  only the sign-in and the `trina-chrome` server; its built-in web search and the account's own app connectors stay on).
- **Arms:** without the skill, and with it (the exact files `trina-chrome install` writes: the project's
  `.claude/skills/trina-chrome` for Claude Code, `~/.agents/skills/trina-chrome` for Codex). 3 runs of each prompt per
  arm and agent: 144 runs. Subscription sign-ins only, no API key.
- **Counted:** the first tool call that is not reading the skill (Claude Code's `Skill`/`ToolSearch`, Codex's `cat` of
  SKILL.md). [analyze.py](analyze.py) reads [results.jsonl](results.jsonl).

## Results

| Agent | Arm | 6 signed-in prompts × 3: first tool | 6 public prompts × 3: first tool |
|---|---|---|---|
| Claude Code | no skill | `trina-chrome` 18/18 | web 15, none (answered) 3, `trina-chrome` 0 |
| Claude Code | skill | `trina-chrome` 18/18 | web 16, none 2, `trina-chrome` 0 |
| Codex | no skill | `trina-chrome` **6/18**; account app connector 5; no tool (said it cannot) 6; web 1 | web 18, `trina-chrome` 0 |
| Codex | skill | `trina-chrome` **15/18**; account app connector 2; no tool 1 | web 18, `trina-chrome` 0 |

- **Codex:** with the skill it reached for the person's browser on 15 of 18 signed-in prompts instead of 6. Without it,
  it often answered that it could not reach the account (6) or used its account connectors (5; for Google Calendar that is
  a fair choice too). It read the skill file first in 12 of the 18 signed-in runs.
- **Claude Code:** already chose our tools on every signed-in prompt without the skill (the MCP server's instructions
  carry the same "when" line), so there was nothing to gain. With the skill it started with `list_browser_profiles`
  a little more often (12/18 against 10/18).
- **Public prompts:** no arm pulled them onto our tools (0 of 72). The skill says to use them only when a signed-in
  session is needed.

## Read with care

- n = 18 per cell; three runs per prompt. Codex's gain (6 → 15) is large next to that; Claude Code's numbers are at the
  ceiling in both arms.
- The tools failed (no profile connected), so later steps were not judged; only the first choice is measured.
- The prompts were written for this check, not drawn from a benchmark.
