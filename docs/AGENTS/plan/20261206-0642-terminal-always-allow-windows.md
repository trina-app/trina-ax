# Always allow on Windows for lines of several commands (`;` and `|`), part by part as on the Mac

- Date (UTC): 2026-12-06 06:42
- Branch: `feat/terminal-always-allow-windows`
- Status: in progress
- Where: desktop (`desktop/src/common/terminal-rules*.ts`). Why: the desktop terminal's rule matcher lives there (see
  docs/REPOSITORY-RULES.md)
- Version impact: minor, because Windows gets Always allow for lines it asked about every time before

## Goal

On the Mac, a line of several commands (`npm test && git status`, `git log | grep fix`) is split into its commands and
each is matched against the person's rules: Always allow covers it, or the card offers the missing part. On Windows the
PowerShell reader (#1017, [20261203-terminal-rules-powershell](../../decisions/20261203-terminal-rules-powershell.md))
reads one plain command only, so any `;` or `|` line asks every time with no Always button. Windows should behave like
the Mac, and like Claude Code, which splits PowerShell lines on `|` and `;` (and on `&&`/`||` in PowerShell 7+ only)
and checks each command.

## Scope

In:
- Split a Windows PowerShell 5.1 line on `;` (statements) and `|` (pipes), then read each part with the existing
  one-command reader (`psWords`). Parts that are not one plain command with constant words make the whole line ask
  with no Always, as today: script blocks, `&`, `iex`, `-EncodedCommand`, `$(...)`, backticks, redirects and so on.
- Match each part as the single-command path does today (alias to cmdlet, case-insensitive, read-only cmdlets, the
  program table, never-rules, paths), and combine the results the way the POSIX path does (all covered → run; a
  missing part → offer it; any part never coverable → no Always).
- Pipes: a program after `|` gets the POSIX never-rules for piped input (a runner reading its program from the input).
  The only cmdlet allowed after `|` is Select-String with no path, and only when every earlier part of the pipe is a
  program, so it reads text and never files that the input names by property.
- A git read in a line where a rule covers another part needs its own rule, as on POSIX (the run is not a no-click one,
  so the repository's hooks could run).

Out:
- `&&` and `||`: Windows PowerShell 5.1, the shell the AI's tab runs, cannot parse them (the line fails to run). They
  stay refused.
- `Set-Location`/`cd` in a line of several commands: always asked (no folder tracking across parts on Windows yet).
- cmd.exe: never a tab shell (the tab is always `powershell.exe -NoProfile`); unchanged.
- Alias handling stays as it is (an alias is matched as its cmdlet). Claude Code does the same: "Common aliases are
  canonicalized before matching ... Matching is case-insensitive" (code.claude.com/docs/en/permissions).

## Steps

1. `psLine()` in `terminal-rules-ps.ts`: split on `;` and `|`, reading each part with `psWords`.
2. `decidePowerShell()` in `terminal-rules.ts`: one part at a time, combined like POSIX `decide()`.
3. Tests: unit tests for the split and the matching, injection attempts (all ask), and a check against the 5.1 parser
   fixture (the statement and pipe counts PowerShell read).
4. Decision file and `changes/` note.

## Decisions

`docs/decisions/20261206-terminal-always-allow-windows.md`; it changes the "a pipe: asked every time" and "Left
out: pipes and `;` lines part by part" lines of
[20261203-terminal-rules-powershell](../../decisions/20261203-terminal-rules-powershell.md).

## Risks

Security: a misread split would let a hidden second command ride on a rule. The split cuts at every `;` and `|`
character, even inside quotes; a part cut inside a quote has an unclosed quote and the reader refuses it, so the whole
line asks. No migration, no UI or language change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/e-terminal-rules-ps.test.ts`,
`tests/unit/e-terminal-rules-ps-parser.test.ts`, the other `tests/unit/e-terminal*.test.ts`.

## Result

Built as planned: `psLine()` (cut at every `;`/`|`, each part through `psWords`, at most 16 commands) and
`decidePowerShell()` now one command at a time (`psPart`), combined like POSIX `decide()`. Single-command lines give
the same results as before. Tests: 16 new ones in `e-terminal-rules-ps.test.ts` (the split, what runs and is offered,
92 injection attempts, all asked with no Always) and 2 against the 5.1 parser fixture. Four existing expectations
changed: `npm test; calc` now offers `calc`, and `npm test; Remove-Item x`, `npm test | iex` and `iwr … | iex` say
`never` instead of `form` (still asked, still no Always). Not yet run on a real Windows PC; the fixture has only a few
`;`/`|` lines, so a wider 5.1 corpus run would be a good follow-up.

After the security review (fac90d8): a runner after a pipe is never covered (Mac and Windows; `python -m code` and the
like made a flag value look like a script), programs with a shell escape are never covered after a pipe, and a
read-only command with a path after a command that is not read-only needs its own rule. After Windows QA of 0.40.0
(`Get-Date` asked every time): harmless core cmdlets get an exact Always offer. All in the decision file. PR #1141.
