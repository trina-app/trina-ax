# Free reads follow-up: content walks skip what the tool skips

- Date (UTC): see the file name
- Branch: `fix/free-reads-walk-scan` (stacked on #1345)
- Status: done
- Where: desktop/ (`common/terminal-rules.ts`, `common/terminal-guard.ts`), shared/ (`terminal_run` description).
  Why: the command checker lives in the desktop app (docs/REPOSITORY-RULES.md)
- Version impact: patch (fewer questions for searches of a whole repository; same rules otherwise)

## Goal

After #1345, a search of a whole repository asked in real use. In this repository, `rg -g '!.env*' PLANS` and
`grep -rn --exclude='.env*' PLANS .` both showed a card.

What tripped first:

- The secret scan's 20 000-entry cap. The repository has about 129 000 entries, mostly `node_modules` and `tests/.work`.
- The secret-name pattern: `credentials*` (case-folded) matched code such as `Credentials.tsx` and `credentials.spec.ts`.
- `*.asc` matched a tracked public signing key.
- `-g "!.env"` in double quotes was refused by the guard, as possible history expansion.

## Steps

1. rg in a git repository: the scan reads what git does not ignore (`git ls-files --cached --others --exclude-standard`,
   sealed). It falls back to a full walk when a `.ignore` or `.rgignore` file is listed (one can bring an ignored file
   back), or when `-u`, `--no-ignore` or `--no-ignore-vcs` is given. `.git` is skipped. An `!` glob can also leave a
   folder out.
2. grep skips nothing by itself; `--exclude-dir` leaves a folder out.
3. The scan looks only at names (`readdir` with file types, no lstat each). It stops at the first file left in, within
   400 000 entries and 2.5 s; past that it asks.
4. Names: `credentials` with any prefix or suffix (`gcp-credentials.json`, `credentials-prod.json`,
   `credentials.yml.enc`) except code and other non-data files (`Credentials.tsx`, `credentials.spec.ts`,
   `106_credentials.sql`); `.asc` counts unless its first line is a public key or a signature. Added
   `~/.config/fish/fish_history`.
6. Re-review of #1352:
   - An include glob or a file type turns off the git-ignore shortcut (an include reads ignored files too). The scan
     then counts only the secret files an include can match (`rg -g '*.ts' x` stays free).
   - `.ignore` and `.rgignore` are also looked for among what git ignores, and on disk from the start up to the
     repository's top.
   - A submodule or a repository inside is walked whole.
7. Round 2: globs with `{`, `[` or `\` (an include matches anything, an exclude leaves nothing out); `.ignore` and
   `.rgignore` up to `/`; `.asc` read whole up to 1 MB for a private key (not a regular file, or bigger: secret, and
   links followed); `credential.json`, `service-account*.json`, `*sa-key*.json`, `credentials*` with a data extension.
5. `!` inside double quotes before `.`, `/` or a space passes the guard and the reader. Every AI tab turns history
   expansion off first. The tool description tells the AI to put such patterns in single quotes anyway.

## Decisions

Extends [20261210-free-reads-like-claude-code](../../decisions/20261210-free-reads-like-claude-code.md) ("content walks").

## Tests

`tests/unit/e-terminal-free-reads.test.ts`, the "content walks skip what the tool skips" section, uses a fixture
repository with `node_modules/pkg/.env`, `key.pem` and `.work/credentials.key`. The terminal and folder-sync suites,
typecheck and check:prepush also run.

## Result

In this repository, `rg -g '!.env*' PLANS` now runs free. `grep -rn --exclude='.env*' PLANS .` still asks, because grep
reads the gitignored `tests/.work/**/credentials.key` and `*.pem` files. Adding `--exclude-dir=.work
--exclude-dir=node_modules` makes it free.
