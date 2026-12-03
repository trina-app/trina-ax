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
  - A run in a subfolder of the repository, or in a linked worktree whose main repository is outside the folder,
    is asked (the check sees only the run's folder).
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
