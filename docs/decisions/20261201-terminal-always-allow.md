# The desktop terminal's runs get "Always allow": Claude Code's command rules, per person, computer and folder

- Date: 2026-12-01
- Status: accepted
- Supersedes: the "No Always" rule of [20261130-desktop-terminal-ai](20261130-desktop-terminal-ai.md) ("a command the
  AI chose on the person's own computer is asked each time")
- Branch: feat/terminal-always-shared (the owner, 2026-12-01: "항상 허용은 있어야지."; plan
  [20261201-1543-terminal-always-shared](../AGENTS/plan/20261201-1543-terminal-always-shared.md), reviewed for product
  and security the same day)

- **Ask:** `terminal_run` gets Always allow, as in Claude Code and the Claude app.
- **Rule, what a rule is:** a command pattern in Claude Code's form (code.claude.com/docs/en/permissions), for the
  runs that start in one folder on this computer or a folder under it.
  - `npm run build` is that exact line. `npm run *` is every line that starts with `npm run`, and `npm run` itself.
    `ls *` does not match `lsof`. `:*` at the end means ` *`.
  - A rule made in the home folder covers the home folder only, not every folder under it (it would cover the disk).
  - The folder is the real path (symlinks resolved) of the chat's project folder on this computer, or the home folder.
- **Rule, where rules live:** only in the desktop app (`terminal.json`, version 3), per team and person. The person is
  the one the app itself checked is signed in to that team (`checkBrowserOwner`), never a value a call sends.
  - Only the pane's own bar adds a rule: the "Always allow" press. The press carries the rules the bar showed and the
    app keeps them only when they are exactly the rules it offered. A press within one second of the question
    changing is not taken.
  - The team page can list and remove them through the bridge (Settings › Allowed for Trina, "Terminal on this
    computer"). It cannot add one. The pane's own "Allowed commands" list does the same.
  - The server keeps no copy. The call carries the person it is for (`user`; the app refuses it when another person is
    signed in there) and `alwaysOff` when the team's Always switch is off. Both can only narrow.
- **Rule, matching (the desktop app, `desktop/src/common/terminal-rules.ts`):**
  - The guard of 11-30 runs first and is unchanged.
  - Windows, fish and any shell other than sh, bash, zsh, dash and ksh: asked every time, no Always button. This also
    covers the `.cmd` and BatBadBut quoting problems on Windows.
  - Asked with no Always button, because the line cannot be read for certain: an unquoted `#` (interactive zsh does
    not treat it as a comment), `!` unquoted or in double quotes and a leading `^` (history expansion), any unquoted
    `(`, `)`, `{` or `}`, `$` and backticks outside single quotes, `=cmd`, `~user` and a `~` after `=` or `:`, a no-break space, a zero-width
    or any other invisible character, a trailing `&&`, `||` or `|`, and shell keywords.
  - The line is split on `&&`, `||`, `;`, `|`, `|&` and `&`. Every part must be covered: by a rule of the folder, or by
    Claude Code's read-only set.
  - Before matching, Claude Code's wrappers are stripped (`timeout`, `time`, `nice`, `nohup`, `stdbuf`, `command`,
    `builtin`, `noglob`, bare `xargs`), and leading assignments of a short safe list (`NODE_ENV`, `CI`, `TZ`, `LANG`,
    `LC_*`, ...). Any other assignment stops a match. A command written with a path matches only that path.
  - Never covered, asked every time with no Always: `sudo`, `eval`, `exec`, `source`, exec wrappers, `env` with a
    command, `xargs` with flags, `find -exec` or `-delete`, alias and variable changes, a shell with `-c`, a runner that
    reads its program from its input (`curl … | sh`, `python3 -`), assignments to `PATH`, `IFS`, `LD_*`, `DYLD_*` and the like, and
    installs (`brew install`, `npm i`, `pip install`, ...). A first render on a new computer asks once or twice.
  - A part whose path arguments, `--opt=` values or redirect targets resolve outside the folder, or go through a
    symlink, is asked; so is a flag that moves the work (`--prefix`, `-C`, `--cwd`, `--manifest-path`, `-g`, ...).
    After a `cd` that changed folder, a `git` part is asked (git hooks of that folder would run).
  - Claude Code's read-only set runs without a rule inside a project's folder (never in the home folder of a chat
    without a project, where it would read the whole home folder): `ls`, `cat`, `head`, `tail`, `grep`, `wc`,
    `which`, `diff`, `stat`, `du`, `pwd`, `echo`, `cd`, `git status`, `log`, `diff`, `show`, `branch`, `rev-parse`. A part
    that writes (a redirect, a write flag) is never read-only. Git reads ask where the repository's config names a
    textconv, a filter, an include, an fsmonitor, a pager or an external diff.
- **Rule, what Always offers:** one rule per part that needed one, at most five (Claude Code's limit).
  - `<program> *` for a short list (`ffmpeg`, `ffprobe`, `make`, `remotion`, ...) and `<program> <subcommand> *` for a
    fixed table (`npm run`, `git commit`, `cargo build`, ...).
  - `npx <package> <subcommand> *` (`npx remotion render *`) only when that package is installed in the folder, so
    nothing is downloaded.
  - Everything else, runners of code included (`node x.js`, `go run`, `cargo run`, `uv run`, `npm exec`, `docker run`),
    gets the exact part. A part with a `*` of its own gets none.
- **Rule, the run:** the folder is resolved once per call and used for matching, the bar and the tab. Tabs are kept per
  team, person and chat; another person or a sign-out closes every tab of the person before in that team. The call
  cache is per team and person. The AI's tabs start with `GIT_PAGER=cat`, `PAGER=cat` and command-line git config
  that turns off the repository's fsmonitor, pager and external diff.
- **Rule, the bar:** "Always allow" between Don't run and Run, and one plain line under it: "Won't ask again for
  commands that start with **ffmpeg** in the folder **Site**." The raw patterns and the full folder are behind Details.
  A run that a rule (or the read-only set) covered shows no bar; its tab is tagged "rule". No Always button where it
  could not hold; one quiet line says why.
- **Rule, Always allow means done (Rule A):** a matching rule runs with no click in every chat the person uses,
  also when another person's message, a page, a file or the terminal's own output led the AI to it. Nothing is added on
  top of a rule.
- **Audit:** the `ai.terminal` row gains `rule` (what covered a run without a click; none when the person clicked),
  `tabBy` (a read or stop of the person's tab or the AI's), and two rows: `ai.terminal.rule_added` and
  `ai.terminal.rule_removed` (removals in the pane or Settings go with that person's next result). Admin › Audit shows
  "Rule". Output is still never stored.
- **Why:** Claude Code is the floor, and Always allow is final (Rule A). The review asked for every form a text match
  could misread to be asked, not guessed.
- **Left out:** rules in shared chats are the next PR; deny and ask rules of the person's own; a PowerShell tokenizer;
  a copy of the rules on the server.
- **Tests:** `tests/unit/e-terminal-rules.test.ts`, `tests/unit/e-terminal-store.test.ts`,
  `tests/unit/b-terminal-audit.test.ts`, `tests/unit/e-terminal.test.ts`, `tests/unit/e-terminal-guard.test.ts`,
  `desktop/e2e/terminal-ai.spec.ts`.
- **Version impact:** minor (a new choice on the terminal's question, a new Settings list).
