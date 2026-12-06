# The desktop terminal's rules treat a redirect that only throws output away as harmless

- Date: 2026-12-06
- Status: accepted
- Supersedes: none (adds to [20261201-terminal-always-allow](20261201-terminal-always-allow.md),
  [20261203-terminal-rules-powershell](20261203-terminal-rules-powershell.md) and
  [20261206-terminal-always-allow-windows](20261206-terminal-always-allow-windows.md))
- Branch: fix/terminal-discard-redirects (PR 1 of plan `docs/AGENTS/plan/20261206-0939-terminal-pane-run-ui.md`; the owner
  Dion's ask, relayed 2026-12-06)

- **Ask:** `find ~ -maxdepth 5 -type d -name ".git" -path "*trina*" 2>/dev/null | head -20` was asked every time with
  no Always button. A redirect that only throws output away (`2>/dev/null`, PowerShell's `2>$null`, `| Out-Null`)
  should not take Always away.
- **What blocked it (POSIX):** not the redirect. POSIX already read `2>/dev/null` and the like as no write. The line had
  no Always button because find got only its exact line offered, and that line holds a quoted `*` (`-path "*trina*"`),
  which an exact rule cannot show (it would read as a pattern). On Windows every redirect and `Out-Null` made the
  line asked with no Always.
- **Rule, POSIX (`desktop/src/common/terminal-rules.ts`):**
  - These redirects write nothing and change nothing: `>/dev/null`, `1>/dev/null`, `2>/dev/null`, `&>/dev/null`,
    `>>/dev/null`, `&>>/dev/null`, `>|/dev/null`, `> /dev/null` (with a space), and a target that is `/dev/null` after
    quote removal (`>"/dev/null"`, `>'/dev/'null`: the shell opens the same path, nothing expands). The read-only set
    with them runs with no click (as before); a part a rule covers stays covered.
  - `2>&1`, `>&2`, `1>&2`: kept as allowed. They copy stderr or stdout into the pipe or the terminal; no file is opened.
  - The rest of the part must qualify on its own: a discard redirect never adds anything. The text a rule matches is
    the part's words without its redirects, so a later run with another discard redirect is matched by the same rule.
  - find gets `find *` offered (like make and ffmpeg). It only lists names; `-exec`, `-execdir`, `-ok`, `-okdir`,
    `-delete`, `-fprint`, `-fprint0`, `-fprintf`, `-fls` and `-files0-from` are never covered, with or without a rule,
    and its start paths are checked like every path (`~` in a project's folder is outside it). Following links (`-L`)
    still only lists names.
  - Newly asked with no Always (`form`): a descriptor above 2 (`3>/dev/null`, `9>x`: it may be one the shell inherited,
    open on a file the line does not show), a copy to one (`2>&3`, `>&3`), closing one (`>&-`, `2>&-`, `<&-`: the next
    file the program opens takes that number and gets its output), and `>&word` (a file in bash and zsh).
  - Unchanged: `>/dev/tcp/…`, `>/dev/udp/…`, `>/dev/null/../x`, `2>/dev/nullx`, `>"/dev/null"x` and any other device are
    outside the folder (asked); `>$null` and `>"$x"` are asked as a form (`$`); a redirect to a file is never read-only and
    is asked every time (next rule).
- **Rule, PowerShell (`desktop/src/common/terminal-rules-ps.ts`, `psLine(…, { discard: true })` for decide):**
  - At the end of a command, `>$null`, `1>$null`, `2>$null`, `*>$null` (a space before `$null` allowed; `$NULL` is the
    same variable) are taken off before the command is read; several in a row too. Only at the very end: a redirect
    inside a quote would leave the line ending in the quote or a quote left open, which the reader refuses.
  - `| Out-Null` as the last command of a pipe, with no word of its own, is taken off.
  - What is left is read as before: the read-only cmdlets and git reads run with no click, programs get their offers
    and rules, never-covered commands stay never covered.
  - Still asked with no Always: `2>$null2`, `2>$nullx`, `>$env:x`, `${null}`, `>> $null`, `3>$null` (other streams),
    `2>&1`, `> NUL` (a device name through the FileSystem provider: not read here), any file, `<`, a redirect in the
    middle of a command, `| Out-Null -InputObject x` or `Out-Null` before another command, `Out-File`, `Set-Content`,
    `Tee-Object`, `Out-Default`, `Out-Host`.
- **Rule, a redirect to or from a file inside the folder (POSIX), owner's brief "every other redirect stays
  always-ask":** a part with a redirect whose target is anything but `/dev/null` (`> out.txt`, `>> log`, `2> err`,
  `< in.txt`; a target outside the folder was already asked) is never covered by a ` *` rule. Always allow offers the
  exact part with its redirects (`npm run build >out/log.txt 2>&1`), and only such an exact rule covers it; an exact
  rule of the command alone (`npm run build`) no longer covers it with a redirect added. Before, a ` *` rule covered a
  redirect to a file inside the folder (20261201: `npm run *` covered `npm run build > out/log.txt`); with `find *` new,
  that would have let `find . > notes.md` run with no click. PowerShell already refused every file redirect.
- **Rule, unquoted globs (security review of #1161):** a ` *` rule never covers a part with an unquoted glob argument
  (`*`, `?`, `[`), and no rule is offered for one: the shell expands it to the folder's file names, which may be options
  (`find . -de*` with a file named `-delete`, `find . -ex* sh -c id {} +` with one named `-exec`, `make build*` with one
  named `--eval=…`; through `nice` and `command` too). For find, an unquoted glob word that starts with `-` is never
  covered, also by an exact rule. The read-only set already refused them. Quoted patterns (`-name "*.ts"`, the owner's
  `-path "*trina*"`) are not globs to the shell and keep `find *`. PowerShell passes globs to a program as written, so
  this is POSIX only.
- **Tests:** `tests/unit/e-terminal-rules.test.ts` and `tests/unit/e-terminal-rules-ps.test.ts`, "redirects that only
  throw output away": the owner's line, each allowed form, and each form that must still ask.
- **Version impact:** patch. A fix to which lines get Always allow (wider for discards and find, narrower for file
  redirects); no new setting, store format or API.
