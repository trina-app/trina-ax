# "Always allow" for the AI's terminal runs on Windows (a conservative PowerShell reader)

- Date (UTC): 2026-12-03 07:17
- Branch: `feat/terminal-always-allow-windows`
- Status: done
- Where: desktop (`desktop/src/common/terminal-rules*.ts`, `terminal-guard.ts`, `terminal.ts`, `main/terminal.ts`).
  Why: the Windows desktop app is the person's own computer, like the Mac (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new choice on the Windows terminal's question: Always allow, and runs without a click)
- Parent plan: Windows/Linux parity, item PR-E, gap G3 (`20261203-0700-windows-parity.md` on `plan/windows-parity`)

## Goal

On Windows every AI command in the desktop terminal asks and offers no Always allow (`decide()` returns `why:
'platform'`), because the rule matcher reads only POSIX shell and the Windows tab runs Windows PowerShell 5.1. A
Windows person should get what a Mac person gets: the read-only set runs with no click in a project folder, and the
question offers Always allow with the same rules, the same store and the same card. Always allow stays final.

## Scope

In:
- A PowerShell reader (`terminal-rules-ps.ts`) used by `decide()` when the platform is win32 and the shell is
  PowerShell. It reads one plain command with constant arguments and nothing else; anything it cannot read for certain
  asks with no Always, as today (`why: 'form'`).
- The guard (`checkCommand`, shell `powershell`) refuses typographic dashes and quotes PowerShell reads as `-`, `'`,
  `"`, and Unicode spaces.
- Command names through a fixed table of the Windows PowerShell 5.1 default aliases and built-in functions. Only the
  listed read-only cmdlets (Get-ChildItem, Get-Content, Select-String, Get-Location, Set-Location, Write-Output,
  Get-Item) and git reads run with no click; every other cmdlet, alias or built-in function, and a fixed list of
  programs (cmd, powershell/pwsh, wsl, bash, mshta, rundll32, regsvr32, certutil, msiexec, wscript, cscript, forfiles,
  explorer, ...) are never covered.
- Other programs (`npm test`, `git commit`, `cargo build`, ffmpeg, ...) get the same offers and the same never-rules
  as on POSIX (the same functions), on the words the PowerShell reader read.
- No match or offer for a line with `--%`, a leading `.`, `@`, `(`, `)`, `[`, `]`, `{`, `}`, `::`, `#`, `>`, `<`, `&`,
  `|`, `,`, `;`, `$`, a backtick, `%`, `^`, `!` (cmd.exe reads the last three in a `.cmd` shim's arguments), anywhere
  in the line, quoted or not; a pipe is asked every time (no part-by-part matching on Windows).
- Windows paths: case-folded, `\` and `/`; UNC and device paths, drive-relative `C:foo`, rooted `\foo`, provider paths
  (`HKLM:`, `Env:`, anything with `:` but a drive), `-Path:value`, 8.3 names (`~`), trailing dot or space, `:stream`,
  reserved device names (`CON`, `NUL`, `COM1`) and `..` count as outside. A Windows `within()`.
- AI-opened tabs on Windows start PowerShell with `-NoProfile`; the person's own tabs keep their profile.
- Rules kept on Windows survive a restart (`cleanRules` kept only folders starting with `/`).
- A differential test against PowerShell 5.1's own parser: a corpus of 200+ lines, parsed on the Windows QA PC by
  `[System.Management.Automation.Language.Parser]::ParseInput`, its AST dumped to a JSON fixture; a unit test checks
  that the reader never accepts a line whose AST is anything but one plain command with constant arguments, or has
  another command name or other argument values than the reader read. CI runs it without Windows.

Out: PowerShell 7 (`pwsh`) as the tab's shell (the app starts 5.1); pipes into read-only cmdlets; part-by-part
matching of `;` lines; `.\script.ps1` (a leading `.`).

## Steps

1. This plan (first commit).
2. Guard: typographic dashes, quotes and Unicode spaces for shell `powershell`.
3. `terminal-rules-ps.ts`: tokenizer, alias table, read-only cmdlets with their parameters (names, aliases and
   positions from 5.1's `Get-Command`), Windows paths, the decision; `decide()` dispatches to it.
4. Export the POSIX helpers it reuses (never-covered checks, offers, git reads) without changing them.
5. `shellCommand(..., { ai: true })` adds `-NoProfile` on Windows; `cleanRules` keeps Windows folders.
6. Unit tests; differential corpus and fixture from the QA PC.
7. Decision file, changes file, typecheck, unit tests, `check:prepush`.

## Decisions

`docs/decisions/20261203-terminal-rules-powershell.md`. Changes "Windows ... asked every time" of
[20261201-terminal-always-allow](../../decisions/20261201-terminal-always-allow.md).

## Risks

Security: a misread line would run with no click. Mitigation: the allowlist reader (one command, constant words,
no metacharacters at all), the differential test against PowerShell's own parser, and the POSIX never-rules reused
as they are. Mac and Linux unchanged (all existing tests stay). No migration, no UI text change.

## Tests

`bun run typecheck`, `tests/unit/e-terminal-rules.test.ts`, `tests/unit/e-terminal-rules-ps.test.ts` (new),
`tests/unit/e-terminal-guard.test.ts`, `tests/unit/e-terminal.test.ts`, `tests/unit/e-terminal-store.test.ts`,
`bun run check:prepush`; the parser corpus on the Windows QA PC.

## Result

Built as planned. `desktop/src/common/terminal-rules-ps.ts` (reader, 5.1 alias table, read-only cmdlets with their
full parameter lists, Windows paths), `decide()` dispatches to it on win32; the POSIX helpers it reuses are exported
unchanged (the git read check moved into `gitReadOk`, same behaviour). Differences from the plan:
- the differential test also records what a program really receives (an argument printer in the command's place, for
  lines PowerShell itself reads as one constant command) and what each command name resolves to. It showed that 5.1
  splits `-x.y` into two words, drops `''`, and reads `--name` as a string: the reader refuses the first two and
  follows the third;
- `~` in a word going to a program (git's `HEAD~1`) is outside only when something by that name exists (an 8.3 name);
  for a cmdlet any `~` is outside. A last `...` part going to a program is a package pattern (`go test ./...`);
- `decide()` also ran on the QA PC (node, in the work folder) on a real NTFS folder: junctions, 8.3 names, case,
  streams and git reads gave the expected answers (25 of 25). The work folder was removed afterwards.
Corpus: 453 lines, 308 read by the reader, all of them one plain constant command to PowerShell 5.1.26100.
