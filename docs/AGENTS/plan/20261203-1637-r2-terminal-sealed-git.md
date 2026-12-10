# Zero-click git reads run sealed; runner rules and nohup tightened (re-audit 12-03b)

- Date (UTC): 2026-12-03 16:37
- Branch: `fix/r2-terminal-sealed-git`
- Status: done
- Where: desktop (terminal rules, AI tab env), desktop/src/common/chrome-pair.ts. Why: security re-audit 12-03b
  P2-A, P2-B and four P3s in the terminal and native slices.
- Version impact: patch. Security hardening of existing behaviour; no new feature or setting.

## Goal

A git read that runs with no click (`git status`, `log`, `diff`, `show`, `branch`, `rev-parse`) must never start a
program a repository names and never read another repository on the disk. Today a nested repository's filter runs on
`git status`, and a `.git` file, `commondir` or `objects/info/alternates` that points outside the folder lets `git show`
print another repository's files. On Windows a UNC path there would make the pre-check itself reach an SMB host.

Root cause: the zero-click check asked git where the repository is and trusted the answer for the work tree only; it
never checked where git reads from (git dir, common dir, object stores, config paths), and only looked at submodules
under `<common>/modules`, not at gitlinks whose repository sits in the work tree.

## Scope

In:
- `gitRunsPrograms` becomes a sealed check: before any git runs, read `.git` (dir, file `gitdir:`), `commondir`,
  `objects/info/alternates` (recursively) and `http-alternates` ourselves, refuse UNC, `\\?\`, `//host`, drive-relative
  and anything whose real path is not inside the folder (no symlinks on the way), refuse an ancestor or bare-looking
  repository, and pre-scan the config files for includes, `core.worktree` and UNC values. Then git (with the sealed
  env) must report git dir and common dir inside the folder, no checked-out gitlink (embedded or submodule), no
  untracked nested repository other than this repository's own worktrees, and no program or path key in local config.
- `aiTabEnv({ noClick })` adds diff.ignoreSubmodules=all, status.submoduleSummary=false, submodule.recurse=false,
  protocol.allow=never and credential.helper= on top of the hooks/fsmonitor/pager seal (defence in depth; a
  `.gitmodules` `ignore = none` overrides diff.ignoreSubmodules, so the pre-check is the real gate).
- Saved `npx/bunx <bin> *` rules match only while the bin is in the run folder's node_modules/.bin (POSIX and
  PowerShell).
- `nohup` no longer passes the read-only set (still stripped for rule matching, as in Claude Code).
- `writePairKey`: random temp name, flag `wx`.
- PowerShell: a no-dash word that is a known `Get-<Noun>` cmdlet noun gets no Always rule.

Out: trina-chrome pipe reconnect (needs a CreateFileW handle with SQOS passed into Bun's socket; Windows-only FFI we
cannot test here). MYCEL_WHISPER_WORKER (PR #1024).

## Steps

1. Plan (this file).
2. Sealed git check + env seal; regression set tests/unit/e-terminal-git-sealed.test.ts with real fixture repos.
3. Runner rule re-check, nohup, PowerShell Get- nouns, writePairKey; tests.
4. Prove the new tests fail on origin/dev; typecheck, prepush, unit tests; PR into dev.

## Decisions

docs/decisions/20261203-terminal-git-sealed-reads.md: zero-click git reads are sealed reads of one repository
inside the folder.

## Risks

A repository with submodules checked out, an alternates file, or a `.git` symlink now asks for `git status` (one click,
or an Always rule). Windows paths are checked as text before any file access.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, tests/unit/e-terminal-*.test.ts, the new
regression file.

## Result

Built as planned. Additions found on the way: `.gitmodules` `ignore = none` overrides diff.ignoreSubmodules (git 2.50),
so the pre-check is the gate and the env seal the second line; GNU `time -o` also left out of the read-only set; path
keys (core.excludesFile, core.attributesFile, mailmap.file, ...) ask. Regression set
tests/unit/e-terminal-git-sealed.test.ts: 14 of 18 tests fail on origin/dev, all pass here. The trina-chrome pipe
reconnect stays open (Windows-only FFI handle plumbing).
