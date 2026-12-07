# The run card asks like Claude Code and Codex, with the command folded for non-developers

- Date: 2026-12-07
- Status: proposed (needs the security reviewer's OK before merge: it changes B1 of #1172's plan review)
- Supersedes: B1 of [20261206-0939-terminal-pane-run-ui.md](../AGENTS/plan/20261206-0939-terminal-pane-run-ui.md)
  "Plan review" and the "Rule, the card's words" paragraph of [20261206-terminal-pane-removed.md](20261206-terminal-pane-removed.md)
- Branch: fix/run-card-plain-words. Plan: [20261207-0239-run-card-plain-words.md](../AGENTS/plan/20261207-0239-run-card-plain-words.md)
- Owner, 2026-12-07: "사람이 이해할 수 있는 언어로 물어야지"; "클로드 코드, 코덱스를 따라서 하자"; "명령어 보여주는건
  별로야. 우리는 비개발자 대상이니깐"

## Decision

The run card follows Claude Code's Bash permission prompt and Codex's command approval: the headline is the model's
own plain description of the command (`terminal_run`'s `description`; Claude Code's Bash `description`, Codex's
`Reason:`), and the buttons keep Claude Code's order and words. **One difference: both tools always show the exact
command; Trina's card folds it under 자세히 for every kind**, because its people are not developers.

Because the description comes from the model, the card's face carries the app's own reading of the exact line
(desktop/src/common/run-risk.ts `runRisks`): one seal-coloured line per risk category, most serious first, up to 3,
each naming the concrete thing the app read (the files deleted, the host, the other computer, the paths outside the
folder). 자세히 opens by itself when the line has two or more risk categories or the app could not read all of it.

## What this replaces in B1

B1 (#1172) said: "the card's headline is the app's own words, never the AI's" and "the command is always visible as
one mono line". Both go. In their place: **the model's description, plus the app's risk lines (never from the
description), plus the command one click away and opened by itself when risks pile up or the line is unreadable.**
Claude Code and Codex rely on the description plus the visible command; we rely on the description plus the app's
risk lines, and the command is folded.

The trade-off, for the security review: the server or an injected prompt can steer the description ("Show the files"
over a delete). Where the line has a risk category, the risk line contradicts the headline on the card's face. Where it
has none (a plain read, a build, a script the app does not know), nothing on the face contradicts a misleading
headline; the person has to open 자세히. Nothing about what runs without a click changes: that is still the rules'
(terminal-rules.ts) and Auto mode's.

## How the app reads the line

The rules' quote-aware readers (`tokenize`, `psLine` with PowerShell's aliases), every pipe stage on its own, wrappers
unwrapped (sudo, env, xargs, timeout, nice, nohup, …), `find -exec` and `sh -c` read inside; a line the readers refuse
is read roughly (and with patterns for `bash -c "$(curl …)"` and `iex (iwr …)`), so a risk is never lost to a parse
failure. Programs are named by the word as typed: on macOS and Linux the AI's tab is the person's login shell, so an
alias in their own profile could make a word do something else (the rules' existing limit; Windows starts the AI's
tab with `-NoProfile`).

New categories against dev: "runs a program straight from the internet" (`curl … | sh`, `iwr … | iex`,
`curl -o x.sh … && bash x.sh`, `git clone … && make`; these were risk null), "another computer" (ssh; was "sends
data"), "the app can't read all of it" (`eval`, a decoded blob, `-EncodedCommand`, `Invoke-Expression`, a program
named by a variable or a glob). "Changes files in the folder" is said only when nothing more serious is.
