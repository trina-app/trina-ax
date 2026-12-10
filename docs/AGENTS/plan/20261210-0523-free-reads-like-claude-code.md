# Free reads on the person's computer, as in Claude Code

- Date (UTC): 2026-12-10 05:23
- Branch: `feat/free-reads-like-claude-code`
- Status: done
- Where: desktop/ (the command checker `common/terminal-rules.ts` and its PowerShell reader, the run path in
  `main/terminal.ts`, the AI tab's seal), server/ (one prompt line and the `terminal_run` description). Why: runs and
  their checks live only in the desktop app; the engine's words live on the team server (docs/REPOSITORY-RULES.md)
- Version impact: minor. The AI reads anywhere in the home folder with no card and no folder question; no protocol or
  data change (an older server or app keeps today's behaviour).

## Goal

The owner, 2026-12-10, on two screenshots: "너무 자주 물어보는데 이거?? 야 자유롭게 보게 하는거가 어때? 클로드 코드는
자유롭게 보잖아. 왜 더 못한 길로 계속 가는걸까?"

1. "트리나 ax에 대한 기록들 내 로컬에서 좀 더 많이 가져와봐" (a read) opened the folder question "어느 폴더에서
   할까요?".
2. A read-only line (`cd ~/treesoop && for d in …; do echo "== $d"; git -C $d remote get-url origin 2>/dev/null; git -C $d
   log -1 …; git -C $d rev-list --count HEAD …; done; echo; grep -n -A12 "…" …/site.ts | head -70; echo; ls …/plans |
   tail -40`) got a run card that said "앱이 이 명령을 다 확인하지 못했어요" and the received-files footer.

Claude Code is the floor (memory rule "AI should match Claude Code"): Read, Grep, Glob and read-only Bash need no
question. After this change reading is free on the person's own computer, writing keeps today's rules.

## Scope

In:
- **Read-only lines anywhere in the home folder run with no card**, in the chat's folder or with no folder at all:
  `ls cat head tail wc grep egrep fgrep rg find stat file du pwd echo cd which diff basename dirname realpath sort uniq
  cut tr` (each with an allowlist of flags where a flag could write, run a program or follow links while walking) and
  the git reads `status log diff show branch rev-parse rev-list remote (-v, get-url) ls-files ls-tree blame describe
  tag (list)`, also with `git -C <dir>` and after `cd` (the repository is found by walking up and checked as today:
  `gitRunsPrograms`, sealed run).
- **Compound lines are read, not refused**: `&&`, `||`, `;`, pipes, `2>/dev/null`, `2>&1` as today, plus
  `for NAME in WORDS; do …; done` (unrolled: each plain value put in for `$NAME`, `"$NAME"`, `${NAME}`; the loop name
  is a plain lower-case name that is not a shell special such as `path`), so the owner's exact line runs with no card.
- **A built-in deny list of secret places** still asks (by the path as written and by its real path): `~/.ssh`,
  `~/.gnupg`, `~/.aws`, `~/.azure`, `~/.kube`, `~/.docker`, `~/.config/gcloud`, `~/.config/gh`, `~/.password-store`,
  key rings, the Keychains, Cookies, Mail and Messages, browser profiles (Chrome, Chromium, Edge, Brave, Arc, Firefox,
  Safari; on Mac, Linux and Windows), Windows' Credentials, Protect and Vault, the app's own data folder; and files
  anywhere named `.env*` (not `.env.example`/`.sample`/`.template`), `credentials*`, `*.pem`, `*.key`, `*.p12`,
  `*.pfx`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `id_dsa*`, `.netrc`, `.git-credentials`, `.npmrc`, `.pypirc`,
  `.pgpass`. A walk (find, du, rg, `grep -r`, `ls -R`) whose start is the home folder or above, or holds a secret place
  (`~/.config`, `~/Library`, AppData), asks as today.
- **The folder question only for work that needs a folder**: a line that only reads runs in the chat's folder when one
  is linked, else in the home folder, never behind "어느 폴더에서 할까요?". Writes, installs, network and anything else
  keep the folder question and today's rules.
- **No received-files footer on a read**: a read-only run in a folder with received team files runs with no card; the
  flag stays for the next run that is not read-only (the footer is about programs and editors running received files,
  which a read never does).
- Once a line has left the chat's folder with `cd`, a later part is never covered by an Always rule of the folder (a
  rule is for its folder).
- Windows parity: PowerShell's read-only cmdlets (Get-ChildItem, Get-Content, Select-String, Get-Item, Get-Location,
  Write-Output) and git reads anywhere in the home folder with the same deny list (by the system's real path); the
  folder question is skipped the same way. `foreach` loops in PowerShell stay asked (its reader takes no `$`).
- The engine's words: the prompt's terminal line and `terminal_run`'s description say reads need no folder and no
  question, secret places ask, and the whole home folder is still never walked.

Out:
- Auto mode (#1159) and the auto project folder / no cards inside it (#1287): built on top of this, not changed here.
- Globs on read lines (`cat *.md`) still ask: an unquoted glob can expand to a flag (`--pre=x` makes rg run a program)
  or through a link to a secret place. Quoted patterns (`find . -name "*.md"`, `rg -g "*.ts"`) are fine.
- A `.env` file inside a folder a recursive grep walks is read (as Claude Code's Grep does with no deny rule); only
  named paths and walk roots are checked.
- Paths outside the home folder (`/etc`, other users) keep asking.

## Overlap with open plans

- #1159 (Auto mode like Claude Code): its "Read-only actions … are auto-approved" step is this read-only set; Auto's
  hook asks the desktop whether "an exact rule or the read-only set covers this line", so a wider read-only set means
  fewer lines reach the classifier. No conflict; `exactOnly` rules in 자동 are unchanged.
- #1287 (run on this computer first, auto project folder): it removes the folder question for writes later by making
  `~/Trina/<project>` itself. This PR only skips the question for reads; when #1287 lands the read path is unchanged
  (a read runs in the auto folder when there is one, else the home folder).
- dev's folder panel work (#1288, reverted #1269/#1282): untouched (no panel or chip change).

## Steps

1. `terminal-rules.ts`: the lexer reads `$NAME`/`${NAME}` as a marker; `tokenize` unrolls `for` loops and refuses any
   marker left; `readAnywhere` for one part (command and flags allowlist, every path inside the home folder by real
   path and not secret, walk roots checked); `decide` uses it before the folder-only read-only set; a `cd` out of the
   folder stops rules for the later parts; `readsOnly(command)` (every part a read-only command, paths not looked at)
   for the folder question. Same in the PowerShell reader.
2. `main/terminal.ts`: a read-only line skips the folder question (home folder when no folder is linked); a read-only
   allow runs even with received files; the home-walk check takes the checker's answer for a read; the app's data
   folder goes to the deny list.
3. `terminal-ai-shell.ts`: the seal's list of names that must not be shell functions gets the new read commands.
4. Server: the prompt line and the tool description.
5. Decision file, `changes/free-reads-like-claude-code.md`, CONNECTIONS.md only if a connection surface changes (it
   does not: the terminal is not a connection mode).

## Decisions

- New: [docs/decisions/20261210-free-reads-like-claude-code.md](../../decisions/20261210-free-reads-like-claude-code.md)
  (quotes the owner). It changes the "read-only set only in a project folder, never the home folder" lines of
  [20261201-terminal-always-allow](../../decisions/20261201-terminal-always-allow.md) and the folder question of
  [20261130-desktop-terminal-ai](../../decisions/20261130-desktop-terminal-ai.md) for reads only.

## Risks

- Security: the read-only set was kept to the project folder after reviews (#918, #1001, #1035, #1141). The checks
  that made it safe stay (sealed shell, sealed git, flag allowlists, no globs, no redirects but /dev/null, links checked
  by real path); the new risk is reading the person's own files outside the folder, which the owner accepts as Claude
  Code does, with the deny list for secrets. In a shared chat the output can be seen by others: the existing one-time
  "others may see it" notice (shared-connector-warn-once) stays, nothing more.
- Loops: only `for … in …; do …; done` with plain values; nested loops, `while`, `if`, `$` anywhere else still ask.
- Windows: PowerShell's own reader; Mac and Linux share the POSIX one.
- No migration, no UI string change except none (the card's words stay).

## Tests

- Unit: the owner's exact line → allow; writes, redirects into files, rm, curl, installs → still ask; secret paths and
  links to them → ask; walks of the home folder → ask; `cd` out of the folder then a rule → ask; loop edge cases
  (special names, `$` after the loop, nested); PowerShell read in the home folder and a secret path; `readsOnly`.
- `bun run typecheck`, `bun run check:prepush`, `tests/unit/e-terminal*`, `tests/security`, the desktop e2e specs this
  touches (one worker).

## Result

Built as planned. Differences and additions:
- A read with a path needs its working folder in the home folder too (`ls` from a folder above the home folder asks).
- git free reads need a repository (outside one `git diff` compares any two folders); every git word that looks like a
  path, relative ones too, is checked against the deny list and as a walk root.
- An independent security review found two bypasses, both fixed with tests: zsh modifiers after a loop variable
  (`$d:s/X/-/` made `find … -delete`; a `$NAME` followed by `:` or `[` is now refused), and `git -C ~ diff .ssh x`
  (relative paths and no repository; also on Windows, where the old home-folder git branch was put back to project
  folders only).
- A link to nothing (a dangling symlink) counts as not known and asks.
- On Windows git reads from the home folder go only through the new check, which finds the repository on the real disk.
- docs/ASKS.md rows for the run card, the folder question and received code say what reads do now.
- Added the same day at the coordinator's request (asks audit #4 and #9): received team files ask only before a line
  that runs the folder's code, with Always; Always for plain globs (the program's ` *` rule), plain variables (exact
  line), `( … )` subshells and the home folder; terminal_files once per chat and direction (not out of a shared chat).
