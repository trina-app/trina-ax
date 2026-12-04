# The desktop terminal's Always allow works on Windows: a conservative PowerShell reader for the same rules

- Date: 2026-12-03
- Status: accepted
- Supersedes: the "Windows ... asked every time, no Always button" line of
  [20261201-terminal-always-allow](20261201-terminal-always-allow.md) (fish and other shells stay asked)
- Branch: feat/terminal-always-allow-windows (Windows/Linux parity, PR-E, gap G3; plan
  [20261203-0717-terminal-always-allow-windows](../AGENTS/plan/20261203-0717-terminal-always-allow-windows.md); design
  from an independent security review the same day)

- **Ask:** a Windows person gets what a Mac person gets. Until now every AI command on Windows asked and offered no
  Always allow (`decide()` returned `why: 'platform'`): the rule matcher reads only POSIX shell, and the Windows tab runs
  Windows PowerShell 5.1.
- **Rule, the reader (`desktop/src/common/terminal-rules-ps.ts`):** the same rule store, rules, offers and card as on
  the Mac. `decide()` uses it on win32 when the tab's shell is Windows PowerShell. It reads ONE plain command with
  constant words. Anything else is asked with no Always, as before (`why: 'form'`):
  - any of `` ` `` `$` `@` `#` `;` `,` `&` `|` `<` `>` `(` `)` `{` `}` `[` `]` `%` `^` `!` anywhere in the line,
    quoted or not, and `::`. This covers `--%`, splatting, subexpressions, variables (also inside `"..."`), script
    blocks, type literals, comments and `<# #>`, every redirect (`>`, `>>`, `2>`, `*>`, `<`), `&`, `&&`, `||`, `;`, `,`
    and every pipe. `%`, `^` and `!` are refused because a `.cmd` program (`npm.cmd`) gets its words through cmd.exe,
    which reads them;
  - a leading `.` (dot-source or `.\script.ps1`), a command written as a path, with an extension (`git.exe`) or a
    drive (`C:`), a quoted command, a keyword (`if`, `foreach`, `function`, `exit`, ...);
  - a quote in the middle of a word, a doubled quote, a `"` inside `'...'`, an empty quoted word (5.1 drops it), and a
    quoted word with a space that ends in `\` (5.1 passes a program the quote escaped);
  - a parameter with a value bound by `:` (`-Path:value`) or with a `.` (5.1 splits `-a.b` into two words for a
    program), and a number PowerShell rewrites (`1kb`, `0x10`, `007`, `1e3`, `5d`, `.5`, `+5`, more than 9 digits);
  - control characters, any space but the plain one, invisible and format characters.
- **Rule, the guard:** `checkCommand` with shell `powershell` refuses typographic dashes and quotes PowerShell reads as
  `-`, `'` and `"` (U+2013–2015, U+2018–201E) and no-break and other Unicode spaces. Such a line does not run at all
  (the approval bar would not show what runs). POSIX is unchanged.
- **Rule, command names:** through a fixed table of Windows PowerShell 5.1's default aliases (`Get-Alias` with
  `-NoProfile`; `curl`/`wget` are Invoke-WebRequest, `sc` Set-Content, `r` Invoke-History, `where` Where-Object, `diff`
  Compare-Object, `start` Start-Process, ...). Also never a program: the built-in functions (`mkdir`, `more`, `help`,
  ...), the aliases Windows' own modules export (`tnc`, `gip`, `inmo`, ...), and any name with a dash (it is a cmdlet,
  or something PowerShell finds before a program; `docker-compose` is asked every time).
- **Rule, cmdlets:** only the read-only ones: Get-ChildItem, Get-Content, Select-String, Get-Location, Set-Location
  (`cd`, one folder), Write-Output (`echo`), Get-Item. They run with no click in a project's folder (never in the home
  folder or above it) when every parameter is on their list and every path stays in the folder. The parameters are read
  as PowerShell reads them, abbreviations and aliases included, from the full parameter list of each cmdlet: a
  `-name` that could mean a parameter not on the list asks. Not on the list: `-Recurse`, `-Depth`, `-FollowSymlink`,
  `-Include`, `-Exclude`, `-Stream`, `-Wait`, `-Credential`, the common parameters (`-ErrorAction`, `-OutVariable`,
  ...). A wildcard path asks. Otherwise the exact line is offered under the cmdlet's own name (`Get-ChildItem
  -Recurse`, which also covers `ls -Recurse`), never a ` *` rule. Every other cmdlet is never covered, not even by an
  exact rule: `Invoke-*`, `Start-Process`, `Add-Type`, `Set-*`, `New-*`, `Remove-*`, `Import-Module`, `Out-File`, ...
- **Rule, programs:** what POSIX allows, with the same functions on the words PowerShell passes: git reads with no
  click, the ` *` table (`npm test *`, `git commit *`, `cargo build *`, `ffmpeg *`, `make *`, ...), the exact line for
  the rest (runners of code included), and POSIX's never-rules (shells with `-c`, a runner with no script, installs,
  git's other repositories and program options, ffmpeg's protocols, ...). Never covered on Windows as well: `cmd`,
  `powershell`, `pwsh` (any `-e`, `-ec`, `-enc` abbreviation of `-EncodedCommand` or not), `wsl`, `bash`, `mshta`,
  `rundll32`, `regsvr32`, `certutil`, `msiexec`, `wscript`, `cscript`, `forfiles`, `explorer`, `schtasks`, `reg`,
  `winget`, `msbuild` and the other programs that run code a line does not show; `py` with no script.
- **Rule, paths:** compared case-folded, `\` and `/` alike (`winWithin`, and `ruleHoldsIn` on win32). Outside the
  folder: UNC, `\\?\` and `\\.\` paths, a rooted `\foo`, a drive-relative `C:foo`, any other `:` (provider paths
  `HKLM:`, `HKCU:`, `Env:`, `Function:`, `Variable:`, `Cert:`, anything `X::`, alternate data streams `a.txt:s`), `~`
  at the start or in a path (the home folder, 8.3 short names; a plain word with `~` going to a program, git's
  `HEAD~1`, is outside when something by that name is there), a `..` step, a part ending in a dot or a space, a
  reserved device name (`CON`, `NUL`, `COM1`, `nul.txt`), `file:`. A path is checked by its real path
  (`realpath.native`), and a link or junction on the way from the folder down is outside. A folder on a share holds no
  rule. Rules of a Windows folder (`C:\…`) are kept in `terminal.json` (they were dropped on the next start).
- **Rule, no profile:** the AI's tabs on Windows start PowerShell with `-NoProfile`, so a profile cannot put a function
  or an alias in front of a cmdlet or program the reader resolved. The person's own tabs keep their profile.
- **Rule, a pipe:** asked every time on Windows, no Always (no part-by-part matching): a pipe into a read-only cmdlet
  would bind its input by property name, which this reader does not follow.
- **Why:** Claude Code is the floor and a Windows person is a person like a Mac one. The reader is an allowlist: it
  accepts only lines it reads exactly as PowerShell does, so a misread line asks instead of running.
- **Checked against PowerShell itself:** `tests/fixtures/powershell-parser/` holds 453 benign and hostile lines,
  parsed by Windows PowerShell 5.1.26100's own parser (`Parser::ParseInput`) on a real Windows 11 PC: the AST, the words
  a program really received (an argument printer in the command's place, for lines PowerShell reads as one constant
  command), and what each command name resolves to. `tests/unit/e-terminal-rules-ps-parser.test.ts` checks, with no
  Windows, that the reader never accepts a line whose AST is anything but one plain command with constant words, or
  names another command, other words or other parameters. It found that 5.1 splits `-x.y` and reads `--name` as a
  string; the reader refuses the first and reads the second as PowerShell does. `decide()` also ran on that PC on a real NTFS folder (junctions, 8.3 names, case,
  streams, git).
- **Left out:** PowerShell 7 as the tab's shell; pipes and `;` lines part by part; `.\script.ps1`; cmdlets beyond the
  read-only list; programs with a dash in their name.
- **Limit, said plainly:** the aliases of modules installed later (outside Windows) are not in the table. A program a
  person allowed by its exact line runs that line, as on the Mac.
- **Tests:** `tests/unit/e-terminal-rules-ps.test.ts`, `tests/unit/e-terminal-rules-ps-parser.test.ts`,
  `tests/unit/e-terminal-guard.test.ts`, `tests/unit/e-terminal.test.ts`, `tests/unit/e-terminal-store.test.ts`; the
  POSIX tests are unchanged.
- **Version impact:** minor (Windows gets Always allow and runs without a click on the terminal's question).
