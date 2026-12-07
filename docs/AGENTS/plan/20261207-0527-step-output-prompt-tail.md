# A run step's output ends at the run: no next prompt, no zsh `%` mark

- Date (UTC): 2026-12-07 05:27
- Branch: `fix/step-output-prompt-tail`
- Status: done
- Where: desktop (main/terminal.ts runOutput, common/terminal.ts, common/terminal-ai-shell.ts). Why: Mac QA of
  #1200/#1192 (4e FAIL): the step's output still showed a `%` line and the next prompt (`potenlab@192 … %`).
- Version impact: patch. A bug fix of the step's output; no API change.

## Goal

The output a run step shows (and the page sends on) is the run's own output only: never the shell's next prompt,
never zsh's end-of-line mark, for zsh, bash and PowerShell, wrapped or not.

## Scope

In:

1. Why #1192 was not enough: `PROMPT_EOL_MARK=''` only acts in the AI tab's wrapped zsh. A shell the wrapper does not
   start (the QA's `MYCEL_DESKTOP_TEST_SHELL`, a person's own prompt file that sets it again, other shells) still prints
   the mark, and every shell prints its next prompt after the run. `runOutput` took everything after the typed line.
2. The run's end mark: the wrapped zsh and bash prompts start with OSC 133;A (the standard "prompt starts here" mark;
   terminals that do not know it ignore it). The step's output is cut at the first one after the typed line.
3. Shells without that mark: cut at zsh's PROMPT_SP (the standout `%`/`#` mark, or none, then spaces to the edge and
   `\r \r`), and then drop the last line when it is the prompt the tab showed before the line was typed (bash's
   `bash-3.2$ `, PowerShell's `PS C:\…> `), or, once the run is idle, a line shaped like a prompt (a changed folder).
4. Tests: unit tests of the cut on recorded zsh, bash and PowerShell output, and real wrapped zsh / bash tabs through a
   pty (`ls -la` and `printf` with no last newline).

Out (checked, not changed): the composer pill reading 묻기 in a new solo chat while the person's value was 자동. The pill
shows this computer's own mode (app chip, #1192 N1), and each QA run started a new app profile, where this computer's
mode is 매번 묻기 until it is chosen on this computer; it read 자동 after the QA chose 자동 on the sheet. The chip has
the mode with or without a folder (`chip()` sets `auto` in both branches), so nothing waits for a folder.

## Checks

`bun run typecheck`, `bun run check:prepush`, the touched unit tests (e-run-card, e-terminal-git-sealed), desktop e2e
`terminal.spec.ts` with one worker, on Bun 1.3.12.

## Result

Done as planned. `runStepText` / `promptBefore` in common/terminal.ts; `runOutput` uses them with the prompt recorded
when the line is typed. The wrapped shells' seal checks the new prompts (it compares PS1/PROMPT exactly). Unit tests
(recorded zsh/bash/PowerShell output; real wrapped zsh and bash through a pty) and a desktop e2e with an unwrapped zsh
(the QA's setup: person's prompt and default `%` mark) pass; terminal.spec.ts and terminal-ai.spec.ts pass with one
worker.
