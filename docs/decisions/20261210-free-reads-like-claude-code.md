# Reading on the person's own computer is free, as in Claude Code: no card and no folder question for a read

- Date: 2026-12-10
- Status: accepted
- Supersedes: for reads only, the "read-only set holds in a project's folder, never in the home folder" lines of
  [20261201-terminal-always-allow](20261201-terminal-always-allow.md) and of
  [20261203-terminal-read-only-flags](20261203-terminal-read-only-flags.md), and the folder question before every run
  of [20261130-desktop-terminal-ai](20261130-desktop-terminal-ai.md). Writes, installs, network and every other run keep
  those rules.
- Branch: feat/free-reads-like-claude-code (the owner, 2026-12-10; plan
  [20261210-0523-free-reads-like-claude-code](../AGENTS/plan/20261210-0523-free-reads-like-claude-code.md))

- **Ask (the owner, 2026-12-10, on a folder question for "트리나 ax에 대한 기록들 내 로컬에서 좀 더 많이 가져와봐" and a
  run card for a read-only `cd … && for d in …; do … git -C $d log …; done; grep …; ls …` line):** "너무 자주
  물어보는데 이거?? 야 자유롭게 보게 하는거가 어때? 클로드 코드는 자유롭게 보잖아. 왜 더 못한 길로 계속 가는걸까?"
- **Rule, what runs with no click:** a line whose every part is a read (`ls cat head tail wc grep egrep fgrep rg find stat
  file du pwd echo cd which diff basename dirname realpath sort uniq cut tr`, and git's `status log diff show branch
  rev-parse rev-list remote (-v, get-url) ls-files ls-tree blame describe tag (list)`, also with `git -C <dir>`), anywhere
  in the home folder, in the chat's folder or out of it. Compound lines are read part by part: `&&`, `||`, `;`, pipes,
  `2>/dev/null`, `2>&1`, `cd`, and `for NAME in WORDS; do …; done` (unrolled: each plain value put in for `$NAME`).
  The checks that made the old folder-only set safe stay: the sealed shell and git (no prompt, hook, pager, filter or
  signature program; the repository's own config allowlisted: [20261203-terminal-git-sealed-reads](20261203-terminal-git-sealed-reads.md)),
  each command's flag allowlist (no flag that writes, runs a program or follows links while walking), no unquoted glob,
  no redirect but `/dev/null`, every path by its real path.
- **Rule, what still asks (a small built-in deny list, `SECRET_PLACES` in `desktop/src/common/terminal-rules.ts`):** a
  read of a secret place, by the path as written and by its real path (a link to one counts): `~/.ssh`, `~/.gnupg`,
  `~/.aws`, `~/.azure`, `~/.kube`, `~/.docker`, `~/.config/gcloud`, `~/.config/gh`, password stores and key rings, the
  Keychains, Cookies, Mail and Messages, the browsers' profiles (Chrome, Chromium, Edge, Brave, Arc, Firefox, Vivaldi,
  Safari) on Mac, Linux and Windows, Windows' Credentials, Protect and Vault, shell histories, `~/.claude.json`, CLI
  sign-ins (wrangler, vercel, fly, supabase, stripe, netlify, heroku, glab, gws, rclone, oci, sops, hcloud, doctl,
  `~/.config/trina`, `~/.tfx`, the Claude app's data), fish and zsh session histories, chat apps'
  data (Slack, Discord, Signal, Telegram, KakaoTalk), `~/Library/Group Containers`, editors' secret storage, and the
  app's own data folder; and files
  anywhere named `.env` / `.env.*` (not `.example`, `.sample`, `.template`), `credentials*`, ssh keys, `*.pem`, `*.key`,
  `*.p12`, `*.pfx`, `.dev.vars`, `*.tfvars`, `terraform.tfstate*`, `.netrc`, `.git-credentials`, `.npmrc`, `.pypirc`, `.pgpass`. A walk (find, du, rg, `grep -r`, `ls
  -R`) that starts at the home folder or above, or in a folder that holds a secret place, asks as before. Paths outside
  the home folder ask. A card asked for a secret is the usual run card.
- **Rule, content walks (final security review of #1345):** a walk that reads what it finds (`grep -r`, `rg` without
  `--files`) runs with no click only when every file with a secret's name under its start is left out by the line's own
  excludes (`grep --exclude=.env*`, `rg -g '!.env*'`), and the tree has at most 20 000 entries; else it asks. Hidden
  files count for rg too (`-u -u` or a `.ignore` with `!.env` bring them back), and any include (`grep --include`,
  `rg -g <glob>` without `!`, `-t`, `--type-add`) makes the excludes not count. Saved rules never cover such a walk
  either (re-review of #1345). What the tool skips by itself is skipped by the scan too (follow-up): rg in a git
  repository reads only what git does not ignore and never `.git` (unless `-u`, `--no-ignore`, `--no-ignore-vcs`, or a
  `.ignore`/`.rgignore` that could bring a file back); grep skips nothing but `--exclude-dir`. The scan looks at names
  only and stops at the first file left in (400 000 entries, 2.5 s). An include (rg glob without `!`, a file type,
  grep `--include`) reads ignored files too, so the scan then walks everything and counts the secret files an include can
  match. A `.ignore`/`.rgignore` anywhere rg would read it (also one git ignores, or above up to the repository's top)
  and any submodule or repository inside mean a whole walk. `credentials` counts with any prefix or suffix except code
  files; an `.asc` counts unless it starts as a public key or a signature and holds no private key (a regular file up
  to 1 MB, read whole). A glob with `{`, `[` or `\` is read only as far as `*` and `?`: as an include it can match
  anything, as an exclude it leaves nothing out. rg's `.ignore`/`.rgignore` count in every folder above, up to `/`.
  Also secret: `credential.json`, `service-account*.json`, `*sa-key*.json`, `credentials*.json` and other data
  extensions. Listing walks (`find`, `ls -R`, `rg --files`) stay free. Windows
  has no free content walk (its read-only cmdlets take no `-Recurse`), so it is at least as strict.
- **Rule, rules and secrets:** no Always rule ever covers a part that names a secret place or a secret's file, and none
  is offered for it. In the home folder (or above) only exact rules are offered and matched, never a ` *` rule.
- **Rule, git options:** git takes any unique start of a long option, so one that starts a refused option is refused
  (`--ext-dif`, `--show-sig`, `--unset-up`); `git branch` takes only an exact list of listing flags.
- **Rule, the folder question:** only for work that needs a folder. A line that only reads runs in the chat's folder
  when one is linked, else in the home folder, and links nothing.
- **Rule, received team files (and asks audit #4 the same day):** the card "지난번 실행 뒤에 팀 파일이 이 폴더에
  들어왔어요…" comes only before a line that runs the folder's code (`runsFolderCode`: a runner such as node or python, a
  script by its path, npm/pnpm/yarn/bun/npx, make, cargo, go, test and build tools, git commands that run hooks, an
  editor or `open`; a line the checker cannot read counts). A read or a plain file command (`cp`, `ffmpeg`, `mkdir`)
  runs as it would without the flag; the flag stays for the next line that runs code. That card now offers Always as
  any run card does (it used to take it away). GitHub mode's "new commits" card follows the same rule; a line that
  brings commits in and then runs something still never runs on a rule.
- **Rule, leaving the folder:** once a line has gone out of the chat's folder with `cd`, no Always rule of the folder
  covers a later part (a rule is for its folder).
- **Rule, Always for more lines (asks audit #9, the same day):** an unquoted glob whose matches in its folder are known
  and plain (no name starting with `-`, no link, no secret; only in the last step of a path; not after a part that
  changed files) is read as those files: a read runs, and the program's ` *` rule is offered and covers it (`cp *.csv
  out/` offers `cp *`, as Claude Code offers `cp:*`; never for runners, shells or build tools). A plain variable
  (`$HOME`, `"$OUT"`) makes the part exact-rule only: never a free read, never a ` *` rule, its line as written may be
  kept (not a `cd` to one, not a redirect into one, not `$(…)`, backticks, `$1` or `$?`). A `( … )` subshell at a
  command's start is read part by part, and a `cd` inside it ends at its `)`. The home folder itself, picked for a
  run, gets Always for that folder only. terminal_files asks once per chat and direction while the app runs, except
  sending files out of a shared chat, which asks every time.
- **Shared chats:** the one-time "others in this chat may see it" notice of the terminal stays as it is
  ([20261201-terminal-shared-heavy-jobs](20261201-terminal-shared-heavy-jobs.md)); nothing more is added.
- **Windows:** PowerShell's read-only cmdlets and git reads (with `-C`) run anywhere in the home folder with the same
  deny list, by the system's real path. Its reader takes no `$`, so `foreach` loops still ask.
- **Why:** Claude Code is the floor (memory rule "AI should match Claude Code"): its Read, Grep, Glob and read-only Bash
  need no question, and a non-developer cannot judge a card about `git rev-list`. Asking for reads taught people to
  click 실행 without reading, which makes the cards that matter (writes, deletes, installs) weaker.
- **Accepted risk:** the AI reads the person's own files outside the chat's folder with no click, as Claude Code does. Unquoted globs (`cat *.md`) still ask: one can expand to a flag (`--pre=…` makes rg run
  a program) or through a link.
- **Left out:** Auto mode (#1159) and the automatic project folder (#1287) build on this unchanged; reads outside the
  home folder; globs on read lines; `while`, `if` and nested loops.
- **Tests:** `tests/unit/e-terminal-free-reads.test.ts` (the owner's exact line, writes and redirects and rm and curl
  still ask, secret places and links to them, walks, loops, `readsOnly`, PowerShell, `runsFolderCode`, glob rules, the
  home folder), `tests/unit/e-terminal-rules.test.ts` (subshells, variables, globs with a flag-like name), the desktop
  e2e `folder-sync.spec.ts` (received files) and `terminal-ai.spec.ts` (no folder for a read, terminal_files once).
- **Version impact:** minor (a new behaviour for every desktop user; no protocol or data change).
