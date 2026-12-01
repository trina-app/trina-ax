# Desktop terminal: Always allow for runs, the terminal in shared chats, heavy jobs on the person's computer

- Date (UTC): 2026-12-01 15:43
- Branch: `feat/terminal-always-shared` (this plan only; the build goes in the PRs listed under Steps)
- Status: draft
- Where: desktop (E), shared, server chat (B), web settings. Why: the owner's three decisions of 2026-12-01 on the
  terminal released in 0.32.0 (#847, #850, #894). Code owner: pras. Product owner: Dion.
- Version impact: minor. People get a new choice (Always allow for runs), shared and project chats get the terminal,
  and the bridge version goes up. Older apps keep working (see Risks).

## Goal

The owner's decisions on 2026-12-01:

1. "항상 허용은 있어야지." `terminal_run` gets Always allow, as in Claude Code and the Claude app.
2. "공유세션은 왜 또 안되니? 메일도 보고 다 보는데." The terminal tools work in shared and project chats, the same way the
   person's own connections (mail) do.
3. Phones and the web have no terminal. Heavy jobs (video rendering, builds) should prefer the person's computer when
   their desktop app is on. The server (2 CPUs, no GPU) is the fallback.

These replace three rules of [20261130-desktop-terminal-ai](../../decisions/20261130-desktop-terminal-ai.md): "No
Always", "only in the person's own private chat", and "the tools in a scheduled run" (that one changes only in part,
see (f)). The rules already in force still apply: Claude Code is the floor, Always allow means done (Rule A), local
apps get lean security, and fixes cover the general class.

## What Claude Code does (code.claude.com/docs/en/permissions, read 2026-12-01)

We copy this model. Where we differ, the difference is listed under (b).

- **Rules:** `Bash(npm run build)` matches only that exact command. `Bash(npm run *)` matches every command that
  starts with that text. A trailing ` *` also matches the bare command: `ls *` matches `ls`, but not `lsof`.
  `Bash(ls*)` has no space, so it does match `lsof`. `:*` at the end means the same as ` *`. A `*` can also go in the
  middle or at the start. The docs warn: put the `*` after the subcommand.
- **Order:** deny, then ask, then allow. The first match wins, however specific the other rules are. An allow rule
  never makes an exception to a deny or ask rule.
- **Compound commands:** Claude Code splits on `&&`, `||`, `;`, `|`, `|&`, `&` and newlines. Every part must be
  allowed, either by a rule or as a read-only command. A deny or ask rule applies when any part matches, including a
  part inside a subshell, a `$(…)` or a loop. A trailing `&&` with nothing after it cannot be parsed, so no allow rule
  covers it.
- **Saving from the prompt:** "Yes, and don't ask again" saves one rule for each part that needed approval, at most 5,
  never one rule for the whole compound line. The saved form is like `npm test *`. Claude Code offers this button
  only when the rule can show everything it would allow.
- **Stripped before matching:** the wrappers `timeout`, `time`, `nice`, `nohup`, `stdbuf`, `command`, `builtin`,
  `noglob`, and bare `xargs` (not `xargs` with flags). A leading assignment of a known-safe environment variable is
  stripped too. An allow rule never matches past an assignment of any other variable, while a deny rule does.
- **Always asked, whatever the rules say:** exec wrappers (`watch`, `setsid`, `ionice`, `flock`), `find` with
  `-exec`, `-delete` or `-fprint` (and similar), commands that cannot be parsed, and lines over 10,000 characters.
- **Not covered by a rule:** the same program in another form (`/usr/bin/curl`, `sh -c '…'`, `git -C . push`). The
  docs say plainly that rules are not a security boundary around a program.
- **Read-only commands run without asking:** `ls`, `cat`, `head`, `tail`, `grep`, `wc`, `which`, `diff`, `stat`,
  `du`, `cd`, `pwd`, `echo`, and git's read forms, within the working folders. Unquoted globs with write-capable
  flags, `ps e` and writes to `PATH` or `IFS` still ask.
- **Redirects:** a `>`, `>>` or `2>` target is checked as a file write: it must be in the working folders, and a
  target that starts with `~` or holds a glob asks. A `<` target is checked as a read. `/dev/null` and `2>&1` are not
  checked. `tee` targets are checked as well.
- **Where rules are kept:** per repository (`.claude/settings.local.json`). `/permissions` lists every rule with its
  source and can remove it.

## Decisions this plan makes

### (a) Rule scope and where the rules live

- **A rule is `{ pattern, folder }`**, for example `npm run *` in `~/work/site`. `pattern` uses Claude Code's syntax
  without the tool name. `folder` is the real path (symlinks resolved) of the folder the run starts in: the folder
  linked to the chat's project on this computer, or the home folder for a chat without a project. This is Claude
  Code's per-repository scope; our "repository" is the project's folder. A rule covers runs that start in that folder
  only, not in its subfolders.
- **Per person, per computer.** Rules are kept by the desktop app in `<user data>/terminal.json` (`Saved` becomes
  v: 3 and gains `rules: Record<"<team>/<userId>", Rule[]>`), next to the project folders, which are per computer
  already. The `userId` is whoever is signed in to the team window that got the call (the app knows this already; see
  `teams-store.ts` `browser-owner.json`). A rule never covers another person signed in on the same computer, and it
  never covers another computer.
- **The desktop app is the authority. The server only keeps a copy.** Every `terminal_run` comes from the team server
  through the team page. If a call could add or widen a rule, a compromised page (XSS) or server could approve its own
  commands. So:
  - a rule is added only by the person's press on the pane's own bar (main.ts `fromTerm`), never by a call;
  - the server and the page can only narrow. A call may carry `revoked: string[]` (rule ids removed in web Settings)
    and `alwaysOk: false` (the team's Always switch is off, or the chat is confidential: `alwaysPlaceOf`). The app
    applies both before matching;
  - after each run, the app sends its current rule list with the result (`terminal.rules`). The server keeps that copy
    for Settings and for the audit log.
- **Seeing and removing rules:**
  - The pane's menu gets "Allowed commands": the rules of this computer for the signed-in person, grouped by folder,
    each with Remove. This list is the authority.
  - Web Settings › Allowed for Trina gets a "Terminal" group with one row per rule, using the server's copy: computer
    name, folder, pattern, date, and Remove. Remove there deletes the server row and puts the rule id in that
    computer's revoked list. The app drops the rule on its next terminal call, or on its next start (pane hello).
  - Both lists say: "Rules apply on this computer only."
  - The server's copy uses `card_always_allow` rows with kind `terminal:<computerId>:<ruleId>` and the rule in the
    detail. If the table has no column for that, add one small table. Check the highest migration number on `dev`
    first (703 on 2026-12-01).
- **The computer id** is a random id that the app makes once and keeps in `<user data>`. It is not a hardware id. The
  computer name is the OS host name, shortened. Both go in the pane hello, and only for an app with terminal v3.

### (b) Matching

New pure module `shared/src/terminal-rules.ts`, used by the desktop. The server uses it only to check and show the
copy. In order:

1. **The guard (`checkCommand`) runs first and is unchanged.** It refuses multi-line commands, here-documents,
   continuations, prompt and hook names, and bidi controls. A refused line is never asked and never matched.
2. **Parse.** For macOS and Linux shells, a conservative POSIX tokenizer handles quotes, escapes and the separators
   `&&`, `||`, `;`, `|`, `|&` and `&`. For Windows PowerShell, a separate tokenizer handles `;`, `|`, `&&` and `||`,
   and matches case-insensitively. If parsing fails, no rule matches and the line is asked, as in Claude Code.
3. **Hard-ask forms.** No rule can approve these. The line goes to the bar with Run and Don't run only, plus one line
   saying why. This is Claude Code's always-ask set, widened only where we do not parse deeper (we ask instead of
   descending):
   - `$(…)`, backticks, `<(…)`, `>(…)`, `( … )`, `{ …; }`, `if`, `for`, `while`, `until`, `case`, `function`;
   - `eval`, `exec`, `source`, `.`, and `sh`, `bash`, `zsh`, `fish`, `pwsh` or `powershell` with `-c` or
     `-Command` or `-EncodedCommand`;
   - PowerShell `iex`, `Invoke-Expression`, the call operator `&`, and script blocks;
   - `sudo`, `doas`, `su`, `pkexec` and `runas`;
   - exec wrappers (`watch`, `setsid`, `flock`, `ionice`), `env` followed by a command, and `xargs` with flags;
   - `find` with `-exec`, `-execdir`, `-ok`, `-delete`, `-fprint*` or `-files0-from`;
   - `alias`, `unalias`, `export`, `set`, `unset`, `declare`, `typeset`, `readonly`, `shopt` and `setopt`, and any
     assignment to `PATH`, `IFS`, `LD_*` or `DYLD_*`;
   - a `$` variable or a glob in the command word.
4. **Split, then check each part.** A part is allowed when a rule for the run's folder matches it, or when it is a
   no-op `cd` (see 6). Every part must be allowed. If one is not, the whole line is asked. Claude Code's deny and ask
   rules have one equivalent here: the hard-ask list in step 3, which wins over any rule. People get no deny or ask
   rules of their own in this work (open question 6).
5. **Normalize before matching**, as Claude Code does:
   - strip the wrappers `timeout`, `time`, `nice`, `nohup`, `stdbuf`, `command`, `builtin` and `noglob` (with their
     own options), and bare `xargs`;
   - strip leading assignments of a fixed safe list: `NODE_ENV`, `CI`, `FORCE_COLOR`, `NO_COLOR`, `TZ`, `LANG`,
     `LC_*`, `DEBUG`, `RUST_LOG`, `RUST_BACKTRACE`, `PYTHONUNBUFFERED`, `PORT`, `HOST`;
   - any other assignment stops an allow match. `NODE_OPTIONS`, `GIT_*`, `BASH_ENV` and the like are never stripped.
6. **`cd`.** `cd <relative path>` counts as allowed when the path has no `..`, `~`, `$`, glob or leading `/`. It stays
   inside the folder. Any other `cd` must match a rule. One extra rule, as in Claude Code: `cd` followed by `git` in
   another part is asked, because git hooks of another folder could run.
7. **Redirects.** A `>`, `>>`, `2>` or `<` target, and a `tee` file, must be a plain relative path inside the folder.
   `/dev/null` and `n>&m` are fine. Otherwise the line is asked. Here-strings are refused by the guard already.
8. **Paths and aliases.**
   - The command word is matched as written. `npm …` never matches `/tmp/npm …` or `./npm …`, and a rule saved for a
     path matches only that path.
   - Aliases and functions in the person's own startup files are the person's own. We match text, not what an alias
     expands to, as Claude Code does. The AI cannot define aliases or functions: that is on the hard-ask list, and the
     guard blocks the hook names.
9. **Matching the pattern.** Claude Code's three rules apply: `*` matches any text, including spaces. A trailing ` *`
   that is the only `*` also matches the bare command. The space before `*` counts. `:*` at the end means ` *`.
10. **Length.** A line over 4,000 characters is refused by the guard already, which is stricter than Claude Code's
    10,000.
11. **The rule the bar offers** (Claude Code's "don't ask again" shape):
    - one rule for each part that needed approval, at most 5;
    - each rule is the program and its subcommand, then ` *`. The second word counts as a subcommand only when it is a
      plain word: not a flag, not a path, no `=`, no quote. Examples: `npm run *`, `git commit *`, `cargo build *`;
    - for runners whose second word is code or a script (`node`, `python`, `python3`, `bun`, `deno`, `ruby`, `perl`,
      `npx`, `bunx`, `pnpm dlx`, `uvx`, `docker exec`, `docker run`, `devbox run`, `mise exec`, `direnv exec`, and the
      shells), the rule is the exact part with no `*`;
    - the list is in one place, with a test; no service or tool name is special-cased anywhere else;
    - a part on the hard-ask list never gets a rule, and if any part is hard-ask, the bar offers no Always.

### (c) Shared and project chats

- **Where the tools are offered.** Shared chats, project-shared chats and a room's side chat (✦) get all three tools,
  as the person's own connections do (`SHARED_TOOLS` in `rooms/ai-tools.ts`; `SHARED_PROMPT_SECTIONS.terminal`).
  Still off:
  - Slack, guest turns (`GUEST_TURN_TOOLS`), confidential, template and restricted runs, and sub-agents (unchanged);
  - scheduled runs (see (f)).
- **Whose computer.** Only ever the message sender's own computer, with the sender's own rules:
  - The server sends the call for the turn's `spec.userId` to that person's own window: the one that sent the turn, or
    under (f) their own online desktop. The relay is already keyed by user and window, and no other user's window can
    be picked.
  - The app checks that the call's user is the person signed in to that window. If not, it refuses: outcome
    `refused`, reason `another person`.
  - The rules used are those under `<team>/<that userId>`.
  - Another member's message starts that member's own turn, on their own window, with their own rules. Shared chats run
    one turn at a time and queue other sends ([20261118-shared-chat-queued-sends](../../decisions/20261118-shared-chat-queued-sends.md)),
    so another member's message never joins my turn.
- **What others in the chat see:**
  - the step line ("Run in terminal · npm run build", redacted as now);
  - the AI's answer, which may quote output;
  - in the step, "Ran by the user's rule" or "The user allowed it".
- **What others never see:**
  - The tab's raw output is not stored in the step `detail` or anywhere else on the server, as the audit rule already
    says. Check `addStep` for the terminal tools and add a test.
  - What `terminal_read` and `terminal_run` bring in joins the answer's read record as the asker's own
    (`{ type: 'user', id, via: 'terminal' }`, a k group), like the in-app browser. Someone who sees the chat later does
    not see that answer.
- **The notice: once per person, like a connection (mail).**
  - Before the first terminal tool in any shared chat, the asker alone gets the one notice: "Other people in this chat
    can also see what the AI reads from and runs in your terminal." with one button, Continue. The Korean is "이
    채팅의 다른 사람도 AI가 내 터미널에서 읽고 실행한 내용을 볼 수 있어요." / 계속.
  - It is kept once per person, not per place, following [20261130-shared-notice-once-team-change-always](../../decisions/20261130-shared-notice-once-team-change-always.md).
    The row is `card_always_allow` kind `seen:terminal:*`, `OwnService` gains `'terminal'`, and the code path is
    `confirmSharedConnection` with `notice: 'terminal'`.
  - Settings › Allowed for Trina lists it ("Terminal · notice seen in shared chats") and can reset it.
  - Nothing reaches the desktop before the press, and no press means nothing runs.
  - The Drive and Slack "fresh" rule (ask again while a guest is here or someone else wrote) does not apply. The
    terminal is the person's own connection, and mail has no fresh rule. This is open question 2.
- **Another member's message would make the AI run something on the sender's computer** (a long turn that reads the
  chat, a later turn whose history holds a teammate's request, or a scheduled run):
  - Long turn or a later turn of the sender: it is the sender's turn. A command that matches the sender's rule runs.
    Anything else waits for the sender's click on their own pane, as in a private chat. In a shared chat the bar adds
    the chat's name and "shared chat", so the sender knows where the request came from.
  - The member who wrote cannot answer the bar and cannot make a rule.
  - Scheduled runs: off in this work (f).
- **Prompt injection and Rule A.** A sender's Always is enough. This is what Rule A means here:
  - A run that matches the person's rule goes without asking in every chat they use. That includes a shared chat where
    a teammate's message, a guest's message, a web page, a file, a room read or the terminal's own output steered the
    AI to it.
  - We add no injection check, cap or "after other people's words" card on top of a rule. This is the same as the
    person's own connections (`ownAlwaysCovers`), and as Aside's code tool through the local relay, whose Always holds
    in shared chats.
  - What limits the damage is the rule's shape: a prefix, one folder, every part of a compound line checked, and a
    hard-ask list that no rule can cover. `npm run *` never lets through `npm run x && curl … | sh`. But it does let
    through any script in that folder's `package.json`, and a teammate who can change that file (a shared repository)
    can change what runs.
  - The Always button says it in plain words. The Settings help says: "A rule runs matching commands without asking,
    in every chat, also when someone else's message asked for it."
  - Not covered by a rule: asked every time, on the person's own bar only.

### (d) Audit

- Keep the `ai.terminal` row as it is. Add these fields to `detail`:
  - `rule`: the pattern that allowed a run, or missing when the person clicked Run;
  - `ruleFolder`: shortened, as on the bar;
  - `added`: the rules the person saved with this press;
  - `computer`: the computer name;
  - `shared: true` in a shared chat.
- New `result` values:
  - `ran` stays, with `rule` telling a click from a rule;
  - `server_rule` gains the reasons `notice declined` and `no computer`.
- Admin › Audit (`web/src/pages/admin/Audit.tsx`) shows "Rule" as its own field in the row's details, and `rule:` in
  the one-line summary when it is set.
- Removing a rule, from the pane or from web Settings, writes `ai.terminal.rule_removed` with the pattern and folder.
  The pane's removals reach the server with the next result.
- Still never stored: any output.

### (e) The desktop pane

- **The bar today:** "<App> wants to run", then the exact line in mono, "in <folder>", then Don't run / Run.
- **New, when the line can get a rule:** a third button, "Always allow". Under the buttons, one line shows the exact
  rule or rules in mono, with the folder: "Always allow: `npm run *` in ~/work/site". The button text never shortens
  the rule. Long rules wrap; they are never cut.
- When the line cannot get a rule (hard-ask, or `alwaysOk: false`), there is no third button. In the hard-ask case,
  one quiet line says why: "Runs other commands, so it is asked every time."
- **In a shared chat**, the bar's first line becomes "<App> wants to run (shared chat '<name>')".
- **A run that matched a rule** shows no bar. The AI's new tab gets a small tag, "by rule `npm run *`", and the tab's
  tooltip names the rule. The pane's menu › Allowed commands lists the rules and can remove each.
- Keyboard: Enter is still Run. Always allow has no default key, so it cannot be pressed by accident.
- Every string in the five languages (`desktop/src/common/i18n.ts`), plus `docs/ASKS.md` (`desktop.terminal.run`
  changes, `desktop.terminal.always` is new).
- Check 1440 and 390 wide, light and dark (ui-polish).

### (f) Heavy jobs on the person's computer

- **How the AI knows the computer is there.**
  - The terminal v3 app sends `computer: { id, name, os, arch, cpus, memGB, gpu? }` in its bridge info. `gpu` is
    Apple silicon or the main GPU's name where one call can get it cheaply.
  - The server takes, for the turn's person, the window that sent the turn when it is a terminal v3 desktop.
  - Otherwise (a phone, the web, or another browser), it takes their most recently active connected desktop window
    with terminal v3 (`hub.connectedWindows`, `paneVersion`).
  - The prompt's environment section then says: "The user's computer <name> (<os>, <cpus> cores, <mem> GB[, GPU]) is
    available through the terminal tools; the folder for this chat is <short folder>".
  - With no such window it says nothing, and the tools are not offered.
- **Preference** (prompt wording, general and not tied to one tool):
  - For heavy work (rendering video, building apps, long CPU or GPU jobs), when the user's computer is available and
    the sources are in that folder, run it there with `terminal_run`, follow it with `terminal_read`, and say where the
    result is.
  - Use the server's own tools when no computer is available, when the person declined or did not answer, when the run
    failed, or when the job is one only the server does (for example `save_promo_video`'s own MP4).
- **From a phone or the web,** the call goes to that online desktop window, as a Chrome profile is reached from a phone
  turn today (`browserWindow`):
  - A run that matches a rule goes.
  - Any other run waits on that computer's bar. The phone's step says "Waiting for your OK on <computer>".
  - After 3 minutes with no answer, it ends as `timeout` and the AI falls back to the server.
  - This is open question 4.
- **Scheduled runs: off** in this work. Nobody is at the bar, and the decision of 11-30 kept them out. Open question 5
  recommends allowing only rule-matched runs later.
- **Files in and out.** A render whose sources are team files needs them on the computer, and needs the result back in
  the chat. That is PR 3: one tool, `terminal_files { in?: team paths, out?: paths under the folder }`.
  - The desktop app downloads team files the person may read into the folder, and uploads finished files to the chat's
    files through the team page session, as work files already do.
  - A size cap and no symlink escape apply.
  - In a shared chat, an upload goes through the same read record.
  - This is open question 7. Phase 1 works only for sources already in the folder.

### (g) Codex and the other engines

- The three tools are server tools in the turn's tool set (`chat/tools.ts`). Every engine gets the same tools: the
  Claude Code login engine, Codex and the API engine. Rules, matching and the bar are in the desktop app, so they do
  not depend on the engine.
- Neither engine's own shell is used for this. Claude Code's Bash and Codex's local shell run on the server, not on the
  person's computer, and their own approval settings (Claude Code's `permissions`, Codex's approval policy) do not
  apply to the person's computer.
- Test: the tool list of a Codex turn and of an API-engine turn in a desktop chat holds `terminal_*`, and the same rule
  runs the same line with no bar under each engine.

### (h) Tests

Unit tests:

- **`tests/unit/e-terminal-rules.test.ts` (new):**
  - the Claude Code table (`npm run build` and `npm run *`; `git log * main`; `ls *` against `lsof`; `ls*`;
    `* --version`; `:*`);
  - compound lines: every part must match; `safe && other` asks; a trailing `&&` asks;
  - pipes, `;`, `&` and `|&`;
  - the hard-ask list: each item, including inside quotes where the shell would still run it;
  - wrappers stripped (`timeout 30 npm test`); `xargs -n1` not stripped;
  - safe and unsafe env prefixes (`NODE_ENV=test` against `NODE_OPTIONS=…`, `PATH=…`);
  - paths: `/usr/bin/npm` and `./npm` against `npm *`;
  - `cd` inside the folder, `cd ..`, `cd ~`, and `cd x && git …`;
  - redirects: in the folder, `/dev/null`, `2>&1`, `~/x`, `../x`, a glob, and `tee`;
  - the folder scope (realpath, a symlinked folder, a subfolder does not count);
  - the offered rule (subcommand ` *`; the exact line for runners; at most 5 rules; none when any part is hard-ask);
  - PowerShell: case-insensitive, splits, `iex`, `&`, `-EncodedCommand`;
  - unparseable lines ask;
  - the guard runs first.
- **`tests/unit/e-terminal-guard.test.ts`:** unchanged cases still pass, and a guard-refused line never reaches
  matching.
- **`tests/unit/e-terminal-store.test.ts` (new):**
  - `terminal.json` v2 → v3 keeps the folders;
  - rules are kept per `<team>/<userId>`; another person signed in gets none;
  - `revoked` and `alwaysOk: false` narrow; a call can never add a rule;
  - the copy sent with a result.
- **`tests/unit/b-terminal-audit.test.ts`:** `rule`, `added`, `computer`, `shared`; no output in any row or step;
  `rule_removed`.
- **`tests/unit/b-terminal-shared.test.ts` (new):**
  - offered in shared, project and side chats from a v3 window, and not from a v2 window in a shared chat;
  - nothing goes out before the notice; Continue is kept once per person across chats and projects; Settings reset;
  - another member's turn uses only their own window and rules;
  - a guest's own turn has no tools;
  - the read record (`via: 'terminal'`);
  - confidential, Slack, scheduled and sub-agent stay off.
- **`tests/unit/b-shared-connector-warning.test.ts`:** the terminal notice next to the browser's.
- **`tests/unit/b-terminal-route.test.ts` (new):**
  - a phone turn picks the person's most recent v3 desktop window, never another person's;
  - with no window: no tools, and the prompt says nothing;
  - a timeout leads to the server fallback wording;
  - the prompt line for the computer.
- **`tests/unit/b-ai-allowances-terminal.test.ts` (new):** the Settings list and Remove (server copy, revoked id sent
  with the next call), and the notice row.
- **Engine parity:** the Codex and API-engine tool lists hold `terminal_*` (the existing engine tool-list test file).
- **`tests/unit/e-browser-tools.test.ts` and `tests/unit/windows-cadence.test.ts`:** the bridge version goes up to 3.
  The constant names are unchanged.

Desktop e2e, `desktop/e2e/terminal-ai.spec.ts` (with `fake-team-server.ts`):

- the Always button shows the exact rule; the next matching run has no bar and its tab is tagged;
- a non-matching compound line asks;
- remove the rule from the pane, then the line asks again;
- a revoked id from the fake server drops the rule;
- the shared-chat label on the bar;
- the "another person" refusal.

Checks: `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `go test` (helper
unchanged), the full `tests/unit` and `tests/security`, and the web e2e for Settings and Audit.

### (i) Version impact

Minor: a new visible choice (Always allow), shared chats gain the terminal, and a new bridge field and version.

- An old app (terminal v2) works with a new server: private chats as in 0.32.0, without Always, and no terminal in
  shared chats.
- A new app works with an old server: its rules still match, and the extra result fields are ignored.
- No migration, unless the server's copy needs its own table (then check the highest number on `dev`).

## Steps (one plan, three PRs into one batch)

1. **PR 1 (desktop and shared): rules.** `shared/src/terminal-rules.ts`, the v3 store, the bar's Always, the pane's
   Allowed commands, `revoked` and `alwaysOk`, the rule copy and `computer` in results and bridge info, and
   `TERMINAL_BRIDGE_VERSION` 3. Server: pass `alwaysOk` and `revoked`, keep the copy, add the audit fields, and the web
   Settings rows and Audit field. Decision file `docs/decisions/20261201-terminal-always-allow.md`.
2. **PR 2 (server): shared chats.** `terminalOff` allows shared, project and side chats for v3. Add
   `confirmSharedTerminal` (notice `terminal`), the read record `via: 'terminal'`, no output in steps, the bar's
   shared label (a call field `chatName` and `shared`), the prompt sections, and the
   user-check refusal in the app. Decision file `docs/decisions/20261201-terminal-shared-chats.md`.
3. **PR 3 (server and desktop): heavy jobs.** The computer line in the prompt, phone and web routing to the online
   desktop, the fallback wording, and `terminal_files` if the owner says yes (open question 7). Decision file
   `docs/decisions/20261201-terminal-heavy-jobs.md`.
4. Each PR adds a `changes/<topic>.md`, updates `docs/ASKS.md` and updates the docs line on surfaces in
   `docs/CONNECTIONS.md` ("Where the surfaces are": the terminal is desktop-only, and since PR 3 phone and web reach
   the person's online desktop). The approved heads go in one batch PR to `dev`, as the batch rule says.

## Files this touches (for coordination with pras)

Desktop (E):

- `desktop/src/main/terminal.ts`: the v3 store, matching in `aiRun`, the Always answer, `revoked` and `alwaysOk`,
  the user check, and the rule copy and computer in results
- `desktop/src/common/terminal.ts`: `TermState.ask` gains the offered rules and the shared label; the rules view
- `desktop/src/common/terminal-guard.ts`: no rule change; only an export, if the matcher needs one
- `desktop/src/ui/terminal.ts`, `desktop/src/ui/ui.css`: the Always button, the rule line, the tab tag, and the
  Allowed commands panel
- `desktop/src/preload/ui.ts`: `term.answer(id, yes, always?)`, `term.rules()`, `term.removeRule(id)`
- `desktop/src/main/main.ts`: the `fromTerm` handlers, `paneVersion`, and `computer` in the bridge info
- `desktop/src/common/i18n.ts`
- `desktop/e2e/terminal-ai.spec.ts`, `desktop/e2e/fake-team-server.ts`

Shared:

- `shared/src/terminal-rules.ts` (new), `shared/src/index.ts`
- `shared/src/terminal-tools.ts`: the descriptions mention Always and shared chats
- `shared/src/api/browser.ts`: the call's `revoked`, `alwaysOk`, `shared` and `chatName`; the result's
  `terminal.rule`, `added`, `rules` and `computer`
- `shared/src/desktop-bridge.ts`: `TERMINAL_BRIDGE_VERSION = 3`, the `computer` type
- `shared/src/api/ai-allowances.ts`: the terminal rule rows and Remove

Server (B):

- `server/src/chat/terminal-tools.ts`: `terminalOff`, the shared gate, audit fields, call extras, the copy, routing
- `server/src/chat/turn.ts`: `confirmSharedTerminal`, choosing the terminal window for phone and web turns
- `server/src/chat/browser-notice.ts`: `OwnService` gains `'terminal'`
- `server/src/integrations/connections/tool-allow.ts`: only if the copy's rows are kept through it
- `server/src/chat/tools.ts`: the terminal `add()` in shared chats
- `server/src/rooms/ai-tools.ts`: `SHARED_TOOLS` gains `terminal_*`
- `server/src/chat/prompt.ts`: the shared section, the computer line, the heavy-job preference
- `server/src/chat/i18n.ts`: the notice, the step words, the waiting line
- `server/src/routes/rooms.ts` (AI_ALLOWANCES): list and remove the terminal rows
- `server/src/realtime/hub.ts`: only if `computer` has to be kept from the hello

Web:

- `web/src/components/settings/AiAllowances.tsx`
- `web/src/pages/admin/Audit.tsx`
- `web/src/i18n/{en,ko,es,id,ja,zh}.ts`
- `web/src/lib/browserRelay.ts`: check that the new call fields pass through unchanged (expected: no change)

Docs and tests:

- `docs/decisions/` (three new files), `docs/ASKS.md`, `docs/CONNECTIONS.md`, `changes/*.md`
- the tests listed in (h)

## Risks

- **Security.** A rule is code execution with no click, in any chat, after anyone's words (Rule A, accepted on
  purpose). Two things keep it in check:
  - Only the pane's own bar creates rules. Calls and the page can only narrow.
  - The rule's narrowness, the compound split and the hard-ask list (fixed lists, tested).
  - A fresh Opus security review of PR 1 and PR 2 is needed before the batch.
- **Text matching is not a sandbox.** The Claude Code docs say the same. What a `package.json` script, a Makefile
  target or an alias does is the person's own. The Settings help says so in one sentence.
- **Shared chats show output to others.** The notice covers it, and the read record keeps it from people who join
  later.
- **Phone routing** can run on a computer nobody is at, for rule-matched lines (open question 4).
- **Old apps and stores.** A v2 app is never offered the terminal in a shared chat. Store builds still have no terminal.
- **pras's area.** All desktop and terminal files above. Coordinate the order (PR 1 first) so that two branches do not
  edit `terminal.ts` at the same time.

## Open questions for the owner (one recommendation each)

1. **Per computer or across computers?** Recommend per computer, per folder, as asked. A rule made on the MacBook
   does not run on the office Mac.
2. **The shared-chat notice:** once per person, as for mail (recommended), or "fresh" like Drive and Slack (again in
   each answer while a guest is here or someone else wrote)?
3. **Rule A in shared chats:** a rule-matched run goes with no click even when a teammate's or a guest's message asked
   for it. Recommend yes. That is what "Always allow means done" says. The alternative is to also require the
   `room_change` Always, as the in-app browser's actions do.
4. **Phone and web:** run rule-matched lines on the person's online desktop, while other lines wait on that computer's
   bar and fall back to the server after 3 minutes. Recommend yes.
5. **Scheduled runs:** recommend keeping them off now, and later allowing only rule-matched runs on an online desktop.
6. **The person's own deny and ask rules** (Claude Code has them): recommend later. The fixed hard-ask list covers
   this work.
7. **Files in and out for heavy jobs** (`terminal_files`, PR 3): recommend yes, as a separate PR.
8. **Claude Code's read-only set** (`ls`, `cat`, `git status`, … inside the folder, with no click and no rule): Claude
   Code is the floor, so recommend yes, folder-bound. It may go in PR 1 or wait for a later PR.
9. **Unchanged from 11-30:** should the person see their own terminal audit rows?

## Result

Filled in at the end.
