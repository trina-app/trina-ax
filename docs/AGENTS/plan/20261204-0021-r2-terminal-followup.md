# AI tab shell: no-click lines only after the seal is proven (fourth review of #1035)

- Date (UTC): 2026-12-04 00:21
- Branch: `fix/r2-terminal-followup` (on #1035's head 05d5cb6d; PR after #1035 merges)
- Status: done
- Where: desktop/src/common/terminal-ai-shell.ts, desktop/src/main/terminal.ts. Why: the fourth independent review of
  #1035 found ways the AI tab's plain-prompt wrapper is skipped or undone.
- Version impact: patch. Security hardening of the AI terminal tab; no new feature.

## Goal

A line runs in the AI's tab with no click only when the tab's shell has provably run our seal: no prompt, hook, trap,
line-editor widget, alias or function of the person's startup files can run the folder's git before or around it.

Root cause: the seal is the last step of our startup files, and the app trusted that it ran because the shell had the
right name. `exec tmux`/`exec zsh` in an rc file, a ZDOTDIR set in /etc/zshenv, `setopt no_rcs` or a failed wrapper
write skip it, and hooks outside the cleared lists (traps, sched, ble.sh, zle widgets, functions named like commands,
CDPATH) survive it.

## Scope

In:
- The seal script prints a random per-tab token (an invisible OSC sequence); the app types a no-click line only after
  it sees that token in the tab's output, else the run falls back to asking the person.
- A wrapper that cannot be written: no AI tab in the project folder for that shell (no silent fallback); the wrapper
  folder is re-created if it went missing.
- The seal also: turns the line editor off (zsh `unsetopt zle`, bash `set +o emacs +o vi`, ble.sh detached), clears
  every trap, zsh's sched list, aliases (no-click tabs) and functions named like the read-only commands and `cd`,
  unsets CDPATH/cdpath, gives the output back to the terminal (powerlevel10k's instant prompt), sets
  GIT_CEILING_DIRECTORIES while startup files run in our empty folder.
- Seal files are deleted when the tab ends. Allowlist diff.colorMoved, rerere.autoupdate.

Out: commit.template (still asked).

## Steps

1. Plan (this file). 2. Token handshake + fail-closed wrapper. 3. Seal additions. 4. Regression tests per fixture of
the review (real zsh/bash through a pty, with a control run). 5. Checks, push the branch; Review of the follow-up: hooks cleared by category (zsh `trap -`, every `*_functions` array, every special
function; bash every signal from `compgen -A signal`), tracing off first, mail checks and command_not_found_handle
gone, the seal path off the environment, the person's GIT_CEILING_DIRECTORIES kept, wrapper files named by content.
Known limits: a marker printed by the person's own startup files; background jobs of startup files.
Final review of #1049: the seal verifies its own result (hook arrays, traps, shadowing functions, options, prompts,
readonly leftovers) before it goes into the folder and prints the marker; zsh `rcs` off (no .zlogout).
Increment review: per-shell name lists (oh-my-zsh no longer asked every time), `[[ ]]`, token-named variables, builtins
enabled again, physical folder path, nounset off, PATH checked at the end.

## Decisions

Adds to docs/decisions/20261203-terminal-git-sealed-reads.md (same feature, follow-up).

## Risks

AI tabs lose the person's aliases (no-click tabs) and line editor. A shell that never prints the token asks for
every line.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/e-terminal-*.test.ts.

## Result

Built as planned. The app-side wait is in main/terminal.ts aiCall (a loop: a no-click run whose tab shows no marker in
5 s is asked and started again). Regression set: tests/unit/e-terminal-git-sealed.test.ts "fourth review", real zsh and
bash through a pty for each fixture of the review (exec, no_rcs, cd function, ZERR/ERR/RETURN traps, sched,
accept-line widget, bind -x, aliases, CDPATH, a p10k-style instant prompt), with a control run where the hook fires.
Review of the follow-up: hooks cleared by category (zsh `trap -`, every `*_functions` array, every special
function; bash every signal from `compgen -A signal`), tracing off first, mail checks and command_not_found_handle
gone, the seal path off the environment, the person's GIT_CEILING_DIRECTORIES kept, wrapper files named by content.
Known limits: a marker printed by the person's own startup files; background jobs of startup files.
Final review of #1049: the seal verifies its own result (hook arrays, traps, shadowing functions, options, prompts,
readonly leftovers) before it goes into the folder and prints the marker; zsh `rcs` off (no .zlogout).
Increment review: per-shell name lists (oh-my-zsh no longer asked every time), `[[ ]]`, token-named variables, builtins
enabled again, physical folder path, nounset off, PATH checked at the end.
