# Zero-click git reads are sealed reads of one repository inside the folder

- Date: 2026-12-03
- Status: accepted
- Supersedes: none
- Branch: fix/r2-terminal-sealed-git (security re-audit 12-03b P2-A, P2-B; P3-A, P3-B, P3-C)
- **Ask:** the re-audit found two ways a git read that the AI runs with no click still reached past the folder: a
  nested repository's own filter ran on `git status`, and a `.git` file, `commondir` or `objects/info/alternates`
  naming another repository let `git show HEAD:s.env` print that repository's files. On Windows a share named there
  would make the check itself reach an SMB host.
- **Rule:** a git read runs with no click only when all of this holds (desktop/src/common/terminal-rules.ts
  `gitRunsPrograms`), else it is asked like any other line:
  - The folder itself holds the repository (`.git` there; none in a folder above; the folder is not a bare repository).
  - Before git runs at all, the app reads `.git` (a folder, or a file `gitdir: …`), `commondir` and the alternates
    (also of the alternates, and any `http-alternates` line refuses) itself. Every path must be plain text (no
    `\\host`, `\\?\`, `//host`, `C:rel`, no C-quoting) and inside the folder by its real path with no link on the way.
    No link at any depth in the git dir's refs, objects, logs, worktrees and info (a bounded walk of 20,000 entries;
    more is asked). The config files are parsed by git's own parser (`git config --file … --no-includes --list -z`,
    outside any repository): any include, and any key that is not on a short **allowlist** of plain settings
    (`GIT_SAFE_KEYS`: core format and line-ending flags, hooksPath, remote url/fetch, branch tracking, user, a few
    pull/push/diff defaults), is asked. A blocklist of program keys missed `[diff "x=y"] textconv` and
    `diff.orderFile` (review of #1035), so the rule is an allowlist.
  - Then git, with no GIT_* variable of the person and the sealed config: work tree, git dir and common dir inside;
    local and worktree config on the allowlist again; no checked-out gitlink (a submodule or an embedded
    repository), no initialised submodule, no untracked repository except this repository's own worktrees.
  - Second review of #1035, whole state instead of name lists: the WHOLE git dir and common dir are walked (lstat, at
    most 100,000 entries, else asked) and any link or special file asks; every alternate store is walked too; the
    `.git` file and `commondir` are trimmed exactly as git trims them (line ends only), and the git dir and common
    dir git reports must be the very ones checked; every index path must pass git's verify_path rules (no absolute
    path, no `..`/`.`/empty part, no `.git` in any case or NTFS/HFS spelling); git is run by an absolute path from
    PATH, never from the folder (a spawn on Windows looks in its cwd first).
  - The check and the no-click run use no system or global config (`GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL`
    = /dev/null or NUL), none of the person's GIT_* variables and only absolute PATH entries: so a driver named in
    `.gitattributes` (even the person's own git-lfs) is not defined and nothing runs. `--show-signature` and `%G`
    format placeholders are never zero-click.
  - A linked worktree whose main repository is outside the folder is asked (the check sees only the run's folder).
    `cd sub && git status` stays a read when `sub` is inside the folder and no repository sits on the way.
  - Third review of #1035: **the AI's tab never runs the person's interactive prompt.** A git-aware prompt
    (oh-my-zsh, powerlevel10k, `__git_ps1`, direnv or nvm hooks) ran `git status` in the folder before every line,
    so a zero-click `ls` started the repository's filter. Claude Code, the floor, never runs a prompt either. zsh
    starts with a ZDOTDIR of ours whose files source the person's own (following a ZDOTDIR their .zshenv sets) and
    then drop every hook (precmd, preexec, chpwd, periodic, zle hook widgets, prompt_subst) and set a plain prompt;
    bash starts with an rcfile that reads what a login bash reads and then unsets PROMPT_COMMAND and the DEBUG trap
    and sets a plain PS1 (desktop/src/common/terminal-ai-shell.ts). The shell starts in an empty folder of ours, so
    anything the startup files run runs there; a per-tab script then `cd`s into the folder and, for a no-click run,
    removes the GIT_* variables the startup files set, puts the sealed config back and keeps only absolute PATH
    entries outside the folder. Any other login shell (dash, ksh, fish, ...) gets no zero-click run at all.
  - Files whose content names other files: the multi-pack-index (PNAM) and the commit-graph chain are not read in
    sealed runs (`core.multiPackIndex=false`, `core.commitGraph=false`), and reftable (`tables.list`) is refused
    (`extensions.refStorage` is off the allowlist). The other git-dir files that hold names were audited:
    `worktrees/*/gitdir` is read only by `git worktree`; `modules/` asks; `objects/info/packs` is for dumb http;
    `HEAD` and refs are validated ref names; `commondir`, `.git` and alternates are checked above.
  - `git branch --sort`/`--format` (ref-filter atoms such as `%(signature)` run gpg or gpgsm) and any word with
    `signature` or `%G` are never zero-click. `diff.external=` is no longer set (it broke every git diff).
  - Fourth review of #1035: **the seal is proven, not assumed.** The tab's seal script prints a random per-tab marker
    (an invisible OSC sequence) as its very last step; the app types a no-click line only after it has seen that
    marker, else the tab ends and the person is asked. So an `exec tmux`/`exec zsh` in a startup file, a ZDOTDIR set in
    /etc/zshenv or `setopt no_rcs` (which skip our last step) never get a no-click line. A wrapper that cannot be
    written gives no AI tab at all (never the person's plain shell in the project folder); the wrapper folder is made
    again when it is gone; seal files are deleted when seen or when the tab ends. The seal also turns the line editor
    off (zsh `unsetopt zle`; bash `set +o emacs +o vi`, ble.sh detached), clears every trap and zsh's sched list,
    unsets CDPATH, gives output back to the terminal (powerlevel10k's instant prompt), and, in a no-click tab, removes
    every alias and every function named like a command of the read-only set (`cd`, `git`, `ls`, ...). Startup files
    run under GIT_CEILING_DIRECTORIES of our empty folder (the person's value is put back).
  - Review of the follow-up: hooks are cleared by **category** where the shell allows it. zsh: tracing off first,
    `trap -` (every trap) and every `TRAP*` function, every `*_functions` hook array (zsh_directory_name_functions
    included) and every special function (precmd, preexec, chpwd, periodic, zshexit, zshaddhistory,
    zsh_directory_name, command_not_found_handler), a prompt without named directories (`%/`), no mail checks. bash:
    `set +xv` and a plain PS4 first, then a reset of every signal `compgen -A signal` lists plus DEBUG, ERR, RETURN and
    EXIT, `command_not_found_handle` removed, MAILPATH/MAIL/MAILCHECK unset. The seal file's path is taken off the
    environment before the startup files run; a clicked tab keeps a GIT_CEILING_DIRECTORIES the startup files set.
    The wrapper files have names of their content and are written once (a new temp file and a rename).
  - Final review of #1049: **the seal checks its own result before the marker.** zsh: every hook array empty, no
    TRAP* or special function, no function shadowing a builtin the seal uses (builtin, command, unset, set, trap,
    printf, ...) or, in a no-click tab, a read-only command; zle, xtrace, verbose, prompt_subst, rcs and correct off;
    the prompt ours; no MAILPATH, CDPATH, TMOUT or REPORTTIME; nothing scheduled; no alias in a no-click tab. bash:
    no PROMPT_COMMAND, PS0/PS1/PS2/PS4 ours, no MAILPATH, CDPATH, TMOUT or BASH_ENV, `trap -p` empty, the same
    functions absent (`declare -F`), no readline or tracing, no alias in a no-click tab. Any check that fails (a
    readonly PROMPT_COMMAND, PS1 or hook array, `readonly -f ls`) means no `cd` into the folder and no marker: the
    shell stays in our empty folder and the person is asked. Functions named `builtin`/`command` are removed before
    anything else; zsh runs with `rcs` off at the end, so neither .zlogout nor /etc/zlogout runs when the tab closes;
    the command hash table is reset; history expansion goes off by `builtin set +H` / `builtin setopt no_bang_hist`.
  - Increment review of #1049: each shell checks only the names its own seal calls (zsh: builtin, command, exec,
    unfunction, enable; bash: those it runs plus `[`, `.`, source, test, eval, ...), so oh-my-zsh's bashcompinit
    (`compgen` in zsh) no longer makes every line ask; they are removed first and every builtin is enabled again. The
    checks use `[[ ]]` (a keyword: a function named `[` cannot answer), variables named by the tab's token (a
    readonly `_mycel_ok` cannot fake a pass), trap listings through a file (a subshell does not list trap commands),
    and also require zsh's own tables to be the special ones, no disabled builtin or reserved word, and a PATH of
    absolute entries outside the folder. The folder is compared by its physical path (`cd -P`; chase_links,
    `set -o physical`), and nounset is off. A bash `extdebug` with a failing DEBUG trap skips the seal's commands:
    no marker, asked.
- **Known limits:**
  - The marker proves "our seal ran, or the person's own startup files chose to print it": a startup file can read
    the seal file and print the marker itself. That is the person's own code, which could run git anyway; the folder's
    repository cannot, since nothing of it runs before the marker (the shell starts in our empty folder).
  - Background jobs a startup file starts keep running after the seal (in our empty start folder unless they cd). the check and the run are separate moments (a file swapped between them is not seen; the run
  is sealed by config either way); the walk of the git dir is synchronous on the app's main process (a few
  milliseconds for a packed repository, up to the 100,000-entry bound otherwise); the check runs git from an
  absolute PATH entry outside the folder while the run's shell finds git on its own PATH (absolute entries outside
  the folder only), which may be another git installation.
  - The run itself is sealed too (`gitSeal`, through GIT_CONFIG_* in the AI tab of a no-click run only): no hooks,
    no signature check, `diff.ignoreSubmodules=all`, `status.submoduleSummary=false`, `submodule.recurse=false`,
    `protocol.allow=never`, no credential helper. Clicked and Always-allowed runs keep the person's own git.
- **Why the check is the gate:** filters cannot be turned off by config (their driver names are the repository's),
  and a `.gitmodules` `ignore = none` wins over `diff.ignoreSubmodules` (tested with git 2.50). The sealed config is the
  second line.
- **Also:** a saved `npx/bunx <bin> *` rule matches only while `<bin>` is in the run folder's `node_modules/.bin`
  (bunx otherwise downloads and runs the registry package of that name with no prompt), and `pnpx`, `pnpm dlx`,
  `yarn dlx`, `bun x`, `npm exec` never take a ` *` rule; a part with a writing wrapper is covered only by an exact
  rule of the whole part; `nohup` and GNU `time -o`
  (any long option of `time`, since GNU takes abbreviations) keep a line out of the read-only set (they write a file); PowerShell words that 5.1 runs as `Get-<word>`
  (`clipboard`, `content`, `childitem`, ...) and Pester's no-dash functions are never offered as a program rule.
- **Left out:** the trina-chrome pipe reconnect (peers.ts checks the owner on one handle and connects on another);
  closing it needs a CreateFileW handle with SQOS identification passed into Bun's socket, Windows-only FFI that
  cannot be tested here. A Windows module function without a dash that the noun list misses is still never zero-click.
- **Tests:** tests/unit/e-terminal-git-sealed.test.ts (real fixture repositories, each variant; a real `git status`
  under the sealed env), tests/unit/e-desktop-chrome-pair-winlinux.test.ts (pair key temp file).
- **Version impact:** patch (security hardening of existing behaviour).
