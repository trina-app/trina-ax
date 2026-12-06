# The desktop terminal's Always allow on Windows reads lines of several commands (`;` and `|`), one command at a time

- Date: 2026-12-06
- Status: accepted
- Supersedes: the "Rule, a pipe: asked every time on Windows" line and "pipes and `;` lines part by part" under "Left
  out" in [20261203-terminal-rules-powershell](20261203-terminal-rules-powershell.md); the rest of it stands
- Branch: feat/terminal-always-allow-windows (Windows = Mac parity; plan
  [20261206-0642-terminal-always-allow-windows](../AGENTS/plan/20261206-0642-terminal-always-allow-windows.md))

- **Ask:** Windows behaves like the Mac, and Always allow works as in Claude Code. On the Mac a line such as
  `npm test && git status` or `git log | grep fix` is matched part by part: covered parts run, a missing part is
  offered. On Windows, any line with `;` or `|` was asked every time with no Always button.
- **What Claude Code does:** PowerShell rules have the same shape as Bash rules; "Common aliases are canonicalized
  before matching ... Matching is case-insensitive"; it "checks each command in a compound command independently.
  Pipeline operators `|`, statement separators `;`, and on PowerShell 7+ the chain operators `&&` and `||` split a
  compound command" (code.claude.com/docs/en/permissions, read 2026-12-06).
- **Rule, the split (`psLine` in `desktop/src/common/terminal-rules-ps.ts`):** the line is cut at every `;`
  (statements) and every `|` (the commands of a pipe), and each part must be one plain command with constant words as
  the existing reader (`psWords`) reads it. Otherwise the whole line asks with no Always, as before. The cut ignores
  quotes on purpose: a `;` or `|` inside quotes leaves the part before it with an unclosed quote, which `psWords`
  refuses, so a hidden separator never lets a rule's command seem to stand alone. Refused: an empty part (`a;;b`, a
  leading or trailing `;` or `|`), `&&` and `||` (Windows PowerShell 5.1, the AI tab's shell, cannot parse them),
  `&`, and more than 16 commands. Everything `psWords` refuses is still refused in every part: script blocks, `&` call
  operators, `$(...)`, variables, backtick escapes, redirects, comments, `--%`, line breaks.
- **Rule, matching:** each command is matched as a line of one command is matched since #1017: its name through 5.1's
  alias table and case-insensitive (`ls`, `dir`, `gci` are Get-ChildItem, as in Claude Code), the read-only cmdlets,
  the never-covered cmdlets and programs (`iex`/Invoke-Expression, `powershell -EncodedCommand`, `cmd`, installs,
  ...), the program table, paths. The results are combined as the POSIX `decide()` combines its parts: every command
  read-only or covered by a rule → runs; any command never coverable (or outside the folder, or unreadable) → asked
  with no Always; else the missing commands are offered (at most 5, as on POSIX). A program's words stay
  case-sensitive (programs read them so).
- **Rule, pipes:** a program after `|` gets POSIX's never-rules for piped input (a runner with no script: `| node`,
  `| python`, `| py`, `| node -`). The only cmdlet allowed after `|` is Select-String with no path of its own, and only
  when every earlier command of that pipe is a program: a cmdlet binds its input by property name, so a file object, or
  a Get-Content line (it carries PSPath), would make Select-String, Get-Content or Get-Item read the file it names.
  `git log | Select-String fix` runs with no click; `gci | sls x`, `gc a.txt | sls x`, `git ls-files | gc` ask with no
  Always.
- **Rule, runners after a pipe (security review of #1141, Mac and Windows):** a runner of code after `|` (node, python,
  py, pythonw, ruby, perl, php, deno, bun, lua, Rscript, osascript, julia, irb, tclsh, ..., and versioned names such as
  `python3.12`) is never covered, not even by an exact rule. Before, a runner after a pipe was refused only with
  nothing but flags, and a flag that takes its value as the next word made the value look like a script:
  `gc a.txt | python -m code` with the rule `python -m code` ran the piped file with no click (also `node -r x`,
  `ruby -I lib`, `perl -I src`, `lua -l x`). Runner names are compared case-folded (Windows and the Mac's disk find
  `Rscript` as `rscript`). Programs that read commands from the pipe and have a shell escape of their own (sqlite3
  `.shell`, psql `\!`, mysql `system`, sqlcmd `!!`, gdb, ed, ftp, m4, gnuplot, duckdb, ...) are never covered after a
  pipe either. awk and sed are not on that list (their program is on the line), nor pagers and editors (their commands
  come from the keyboard).
- **Rule, paths after a change (security review of #1141, Mac and Windows):** paths are checked before the line runs.
  After a command that is not read-only (a build may turn `out` into a junction or link outside the folder), a
  read-only command that names a path (`gc out\id_rsa`, `cat out/x`, `ls out`, `grep err out/log`, `cd out`) is no
  longer a no-click read: it needs its own exact rule, and the card offers that line. Read-only commands with no path
  (`ls`, `pwd`, `echo`, `| sls err`, `| grep err`, `| head -n 20`) and git reads are unchanged.
- **Rule, harmless cmdlets get an exact Always (Windows QA of 0.40.0):** `Get-Date` was asked every time with no Always
  ("이런 명령은 매번 물어봐요"): every cmdlet but the 7 read-only ones was never covered, also by an exact rule, while
  Claude Code takes a rule for any command. Now cmdlets of PowerShell's own core modules that only read, compute or
  print (`PS_OFFER_CMDLETS`: Get-Date, Test-Path, Resolve-Path, Split-Path, Join-Path, Get-FileHash, Get-Acl,
  Get-ItemProperty(Value), Get-Process, Get-Service, Get-Host, Get-Culture, Get-TimeZone, Get-Random, Get-ComputerInfo,
  Get-PSDrive, Get-Alias, Get-Variable, Get-ExecutionPolicy, Get-Member, Measure/Sort/Select/Group-Object, Get-Unique,
  Format-Table/List/Wide, Out-String, Write-Host, Start-Sleep, ConvertTo/From-Json, ConvertTo-Csv) get their exact line
  offered under the cmdlet's name (`ps` offers `Get-Process`), and that exact rule covers them; never a ` *` rule and
  never with no click. Their path words are checked as paths (inside the folder; `HKLM:` and other drives are outside).
  After a pipe only the ones that shape objects (Sort-Object, Select-Object, Measure-Object, Format-*, ...) are taken:
  Test-Path, Get-FileHash and the like would bind a piped file's path. A parameter that reaches another computer
  (`-ComputerName`), takes a credential or a session, or sets a variable (`-OutVariable`, `-PipelineVariable`, ...: a
  variable such as `$PSDefaultParameterValues` changes later commands) makes them never covered. Cmdlets that change,
  start, load or prompt (Stop-Process, Set-*, Remove-*, New-*, Start-Process, Invoke-*, Import-Module, Get-Command,
  Get-Clipboard, Get-Credential, Out-File, Export-*, module cmdlets such as Get-NetIPAddress) stay never covered.
- **Rule, a folder change:** `cd`/`Set-Location` in a line of several commands asks with no Always (the later commands
  would run in another folder; not followed on Windows). On its own it is unchanged.
- **Rule, git hooks:** a git read next to a command a rule covers needs a rule of its own, as on POSIX (such a run is
  not a no-click one, so the repository's hooks could run).
- **cmd.exe:** the AI's tab on Windows is always `powershell.exe -NoProfile`; cmd.exe is never its shell, so there is
  nothing to read for it. A tab with another shell still asks with no Always (`why: 'platform'`).
- **Why:** Mac-only behaviour is a bug, and Always allow should cover what it covers in Claude Code. The split adds no
  new way to read a command: each part goes through the same reader and the same checks a single command did.
- **Checked against PowerShell itself:** the fixture of #1017 (`tests/fixtures/powershell-parser/`, parsed by Windows
  PowerShell 5.1's own parser): every fixture line the split accepts has no parse error and as many statements and
  first-pipe commands as the split read, with the same first command; every line 5.1 could not parse, and every line
  with a quoted `;` or `|`, is refused.
- **Left out:** `&&`/`||` (PowerShell 7 is not the tab's shell); following `cd` across commands; cmdlets after a pipe
  other than Select-String.
- **Tests:** `tests/unit/e-terminal-rules-ps.test.ts` ("lines of several commands": the split, what runs and what is
  offered, 92 injection attempts, each asked with no Always; the review's runner, shell-escape and path cases), `tests/unit/e-terminal-rules-ps-parser.test.ts`, `tests/unit/e-terminal-rules.test.ts` (the same review cases on POSIX).
- **Version impact:** minor (Windows gets Always allow for lines of several commands it always asked about).
