# The run card asks like Claude Code and Codex, with the command folded and the app's check failing closed

- Date: 2026-12-07
- Status: proposed (needs the security reviewer's OK before merge: it changes B1 of #1172's plan review)
- Supersedes: B1 of [20261206-0939-terminal-pane-run-ui.md](../AGENTS/plan/20261206-0939-terminal-pane-run-ui.md)
  "Plan review" and the "Rule, the card's words" paragraph of [20261206-terminal-pane-removed.md](20261206-terminal-pane-removed.md)
- Branch: fix/run-card-plain-words (#1210). Plan: [20261207-0239-run-card-plain-words.md](../AGENTS/plan/20261207-0239-run-card-plain-words.md)
- Owner, 2026-12-07: "사람이 이해할 수 있는 언어로 물어야지"; "클로드 코드, 코덱스를 따라서 하자"; "명령어 보여주는건
  별로야. 우리는 비개발자 대상이니깐"
- Security review of #1210, round 1: listing dangers cannot be complete (compound syntax, interpreter one-liners,
  `pwsh -c`, `cmd /c`, upload flag forms, git's global options, env and alias tricks all slipped through), so the card
  fails closed instead (this file's "Checked, or not")

## Decision

The run card follows Claude Code's Bash permission prompt and Codex's command approval: the headline is the model's
own plain description of the command (`terminal_run`'s `description`; Claude Code's Bash `description`, Codex's
`Reason:`), and the buttons keep Claude Code's order and words. Under the headline the app says, in its own muted
text and outside the headline, "AI가 설명한 내용이에요" / "Described by the AI". **One difference from both tools:
they always show the exact command; Trina's card folds it under 자세히 for every kind**, because its people are not
developers.

Because the description comes from the model and the command is folded, the card's face carries the app's own
reading of the exact line (desktop/src/common/run-risk.ts `runCheck`), and that reading fails closed.

## Checked, or not

A line is **checked** only when the app positively knows every part of it as a harmless kind:

- the rules' read-only set (terminal-rules.ts `decide` on that part alone, as the no-click runs use it: `ls`, `cat`,
  `grep`, `git status`, … inside the folder);
- an exact Always-allow rule the person saved (a rule with `*` does not count);
- the project's own build/test/lint/dev scripts (`npm test`, `npm run build`, `bun test`, `pnpm lint`, …) and
  installs of exactly the lockfile (`npm ci`, `--frozen-lockfile`, `--immutable`, `uv sync --locked`);
- `git status`, `diff`, `log`, `show`, `add`, `commit` with no global options and no paths outside the folder.

Every part read with the rules' own quote-aware reader (`tokenize`, `psLine`); assignments in front only from a short
list (`CI`, `NODE_ENV`, `FORCE_COLOR`, `LANG`, …); redirects only to `/dev/null` or another output. **Anything else is
unchecked**: the card shows "앱이 이 명령을 다 확인하지 못했어요" / "The app couldn't check everything this command
does", and 자세히 opens by itself. The app does not try to list every danger.

On top of that, the **specific risk lines** the app did see are shown, most serious first, at most 3, each naming
what it read (files, hosts as ASCII, the other computer, the paths outside the folder first): the whole home folder,
a program straight from the internet, administrator rights, deletes, outside the folder, sends data out, another
computer, installs. 자세히 also opens by itself for two or more of them. A line that is checked shows neither, so the
card stays calm for everyday work.

## What this replaces in B1

B1 (#1172) said: "the card's headline is the app's own words, never the AI's" and "the command is always visible as
one mono line". Both go. In their place: **the model's description, labelled as the AI's; the app's own check, which
fails closed; the app's specific risk lines (never taken from the description); and the command one click away,
opened by itself whenever the line is unchecked or has two or more risks.**

What stays true for the security review:

- A misleading description can only sit on a card that is calm when every part of the line is on the allow-list
  above. For any other line the card says the app could not check it and shows the command.
- The allow-list trusts the project's own scripts, hooks and config (`npm test` runs what `package.json` says, git runs
  the repository's hooks, a package manager reads the project's `.npmrc`), the same as Claude Code does: a person who
  works in a project trusts it. It does not trust options that change what a script or an install runs or where it
  gets packages from: a script run may have only `--silent`, `--if-present` and a few like them before `--`, a
  lockfile install only `--frozen-lockfile`, `--ignore-scripts` and a few like them (`--script-shell=`,
  `--node-options=`, `--userconfig=`, `--registry=`, `--config.*=`, `--python=` make the line unchecked, as the rules
  refuse them).
- The person's exact Always-allow rules are trusted; when Always is offered, the card says on its face what it would
  cover ("항상 허용하면: …"), as Claude Code's "Yes, and don't ask again for: …".
- Programs are named by the word as typed. On macOS and Linux the AI's tab is the person's login shell, so an alias
  or function in their own profile could make `ls` do something else (the rules' existing limit; Windows starts the
  AI's tab with `-NoProfile`).
- Nothing about what runs without a click changes: that is still the rules' (terminal-rules.ts) and Auto mode's.

The description itself is cleaned (main/terminal.ts `cardDescription`): no command-like text, no leading symbols or
emoji, no "[Run]"-like button text, at most two combining marks in a row; and it falls back to the app's own words
when it is invisible-only or repeats one of the card's own sentences.
