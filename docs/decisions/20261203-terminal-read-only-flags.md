# The terminal's no-click reads take only listed flags, and no-click git reads run no hook

- Date: 2026-12-03
- Status: accepted
- Supersedes: none (narrows the read-only set of [20261201-terminal-always-allow](20261201-terminal-always-allow.md))
- Branch: fix/reaudit-1203-local (security re-audit 2026-12-03, P2-1, P2-2, P3-1, P3-2; plan
  [20261203-0345-reaudit-1203-local](../AGENTS/plan/20261203-0345-reaudit-1203-local.md))

- **Ask:** the read-only set ("it only reads in this folder") read outside the folder through a symlink with
  `grep -R`, `ls -L`, `du -L`, `diff -r` and `diff dirA dirB`, and `git status` ran a hook (`post-index-change`) from a
  tracked hooks folder, a clean filter, a diff driver's `command` or `gpg.program`, all with no click.
- **Rule, flags:** `ls`, `grep`, `du` and `diff` (the read-only commands that walk folders) run with no click only
  with flags from a list per command (`desktop/src/common/terminal-rules.ts` `RO_FLAGS`); `diff` only of files. Any other
  flag asks. A list, not a denylist: greps differ (`ugrep` on macOS, GNU, BSD) and some run programs (`--filter`).
- **Rule, git:** every no-click git read (`status`, `log`, `diff`, `show`, `branch`, `rev-parse`) asks when the
  repository's own config names a program (textconv, filters, includes, fsmonitor, pager, external diff, a diff
  driver's `command`, `gpg`, `showSignature`). A run the read-only set let through with no click also gets
  `core.hooksPath=/dev/null` and `log.showSignature=false` as command-line config. A run the person clicked, or a rule
  they made with Always allow, keeps their hooks, as Claude Code would (Always allow means done).
- **Rule, folders above home:** a project folder that is the home folder or above it (`/Users`, `/`) gets no read-only
  set, and a rule of such a folder holds only in that folder, as for the home folder.
- **Why not ask whenever `core.hooksPath` is set:** many repositories set it (husky, `.githooks`); the hooks are off
  for these runs anyway, so asking would only add clicks Claude Code does not.
- **Tests:** `tests/unit/e-terminal-rules.test.ts` ("re-audit 12-03"), `tests/unit/e-terminal-store.test.ts` (a real
  repository whose `post-index-change` hook must not run).
- **Version impact:** patch.
