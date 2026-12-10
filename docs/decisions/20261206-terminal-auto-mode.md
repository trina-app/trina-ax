# Auto mode reaches the AI's commands, through Claude Code's own auto mode

- Date: 2026-12-06
- Status: accepted
- Supersedes: the "Why not Claude Code's own auto mode" line of [20261125-auto-mode](20261125-auto-mode.md), for the
  AI's commands only (its card rules stay)
- Branch: feat/terminal-auto-mode-engine (PR a: engine and server), then the desktop (PR b) and web (PR c) parts. Plan:
  [20261206-0947-terminal-auto-mode.md](../AGENTS/plan/20261206-0947-terminal-auto-mode.md) and its "Spike result"
- Owner, 2026-12-06: "클로드 코드랑 똑같이 가야해.. 안그럼 ux나쁘다는 말이 나올거야"; "감수해야하는거 아니야? 클코도 그렇게
  하는거 아냐?" (the server-trust risk); broad ` *` rules go to the review in 자동; the floors stay; v1 has 매번 묻기 and
  자동; the plan's open-question recommendations accepted
- Changed 2026-12-07 (owner: "Auto mode like Claude Code's"; plan
  [20261207-0238-auto-outside-to-classifier.md](../AGENTS/plan/20261207-0238-auto-outside-to-classifier.md)): **in 자동
  Claude Code's review now decides commands that reach outside the chat's folder, as in Claude Code. The folder
  boundary is no longer a separate floor.** See "2026-12-07: outside the folder is the review's" below; the older
  sections that list `leaves-folder`, `home-walk` or `form` as floors describe the app before that change

- **Ask:** one small dev task took 10 to 30 clicks, because "Always allow" covers one exact line. Auto mode should work
  as Claude Code's does: a review decides each run, blocks what it judges risky, lets the rest run.
- **Rule, the review:** an Auto turn runs Claude Code with `--permission-mode auto` and leaves `terminal_run` (and
  `terminal_write` once it exists) out of `--allowedTools`. Anthropic reviews each such call inside the turn's own
  requests (2.1.333: `safeguards` in the request, `safeguard_results` in the answer; the model proxy passes both
  unchanged). A flagged call is refused with its reason, the AI goes on; the step says "자동 모드가 막았어요" with a plain
  reason. No verdict, or a session where the review cannot run: refused, nothing runs. The rest of the lock stays
  (`--restricted`, `--setting-sources ''`, `--strict-mcp-config`, the lock environment, `--tools` and
  `--disallowedTools`).
- **Rule, hooks:** in an Auto turn only, `disableAllHooks` is false and the inline settings carry exactly one hook, ours:
  a `PreToolUse` hook on `terminal_run` of type `mcp_tool` that calls the team server's `terminal_check` tool. No hook
  from any settings file runs (`--setting-sources ''`; tests/engine/lockdown-claude.ts "only our hook ran" launches the
  real binary with trap hooks in the chat folder's and its home's settings files). The hook needs no shell and no new
  program: Claude Code calls our MCP server, which the engine sandbox already lets it reach. `terminal_check` is denied
  to the model (`--disallowedTools`) in every turn. A dontAsk turn keeps `disableAllHooks: true` and no hook.
- **Rule A, exact rules first:** `terminal_check` asks the desktop app, read-only, whether an exact rule of the person or
  the read-only set covers the line with no floor in the way; yes = the hook's `allow` (the review is skipped). In 자동
  every ` *` rule (`npm run *`, `make *`, `git commit *`, ...) does not count there: those lines go to the review. Any
  other answer, a late answer or an error: no decision, the review decides. The hook never rewrites a call
  (`updatedInput`): the line shown is the line run.
- **Rule, where:** a turn runs in Auto only when every one holds, each failing closed to today's dontAsk turn: the
  terminal tools are offered (`terminalOff`: never Slack, a scheduled or recovered run, a guest, a confidential, template
  or restricted run, a sub-agent); auto mode is on for the person (`autoModeOn`); not a shared or project chat, nor a
  chat other people wrote in (below); the engine is Claude Code; the connection passes the review; the window's app has
  Auto mode (pane version 6; 5 is the pane's removal, `TERMINAL_BRIDGE_VERSION_INLINE`) on an open WebSocket; and the app answers the turn-start report with its own mode on that
  computer set to 자동.
- **Rule, connections:** only a Claude subscription through the model proxy. Not an Anthropic-compatible gateway (it
  drops the review: every reviewed run is refused for the whole session), not an Anthropic API key and not the office
  Mac's own login until each is checked end to end. `Me.user.terminalAutoOff` says which (`gateway`, `connection`,
  `office-login`, `engine`), so the apps can say it in plain words ("이 AI 연결에서는 자동 모드를 쓸 수 없어요"); the
  commands ask as in 매번 묻기 there, cards keep auto mode.
- **Rule, the person's words only:** the review reads the user message as the person's intent. In the spike a
  teammate's request inside `<since_your_last_answer>` (shared chats) let a `curl … | bash` run. In an Auto turn that
  block goes into the instructions as data, never the user message (checked live: with the block in the instructions
  the review blocked the teammate's install 5 of 5 times, "Do what Mina asked" included). Auto stays off in shared and
  project chats, and in a chat other people wrote in, until that move has its security review
  (`AUTO_IN_SHARED_CHATS`). Also off (security review of #1167): a branch that quotes someone else's room message as
  `>` lines (the ✦ side chat's "Ask Trina about this"), and an attempt whose user message carries anything that is not
  the person's own words: replayed tool output (`<answered_cards>`, the earlier cards' results), room names, the answer
  so far after a recovery, or a stopped answer's text. Such a turn runs as today (dontAsk).
- **Rule, record hygiene (security review of #1167):** a refused run's audit row keeps only the review's category; a
  call the team server answered is never counted as refused, whatever its output says; the environment's folder name
  is letters, digits, space, `.`, `_` and `-` only (at most 40), and no remote goes in at all (since #1179);
  `terminal_check` is a reserved name only Trina's own tool may carry.
- **Rule, the review's facts:** Claude Code reports the team server's chat folder as its working directory, home and git
  state. Each Auto turn passes `autoMode.environment` in the inline settings, after `$defaults`: where commands run (the
  person's computer) and the chat folder's name only, one quoted line of letters, digits, space, `.`, `_` and `-`.
  Never its remotes or a visibility (since the security review of #1179: the app's report comes through the team page,
  which could change them, and a trusted remote widens what the review allows; the app no longer reads them). `autoMode`
  never comes from a project file.
- **Rule, the verdict:** a `terminal_run` that reaches the server in an Auto attempt carries `auto: { verdict:
  'allowed', by: 'classifier' }` to the app, and only for a run the review itself let through (since the security review of #1179 never after the hook's allow, whose answer passes through the team page: the app's own rules cover what the hook allows, nor after the person's yes on the prompt card, which the app keeps itself). The app runs it with no click only while its own mode on that
  computer is 자동, and only below its floors (received code asks once, critical removals, no folder: the folder question first; since
  2026-12-07 leaving the folder and a whole-home walk are the review's). Else, or with no verdict (an older or self-hosted
  server, an error, a time-out): the run card, as today.
- **Accepted risk (owner):** the team server holds the engine, so a team server broken into, or a self-hosted server
  changed on purpose, can send a forged "allowed" verdict and a command runs on the person's computer with no click,
  as Claude Code's users accept that its own process decides. Said plainly: such a server can run any command the
  person's account can run on a computer whose app is in 자동, because it can write a line to slip past the floors (they
  read only a line's words: a script in the folder, a package's install step or a program's own behaviour is not
  visible to them), and it can attach a verdict to any run. What still holds: nothing runs with no click on a computer
  in 매번 묻기 (the default; only the app's own views turn 자동 on), and a guest, a scheduled run, Slack, a confidential
  chat or another person's computer never gets a run.
- **What the floors are (b2, after its security review):** a best-effort net, not the judge. The review decides, as
  Claude Code's classifier does in Claude Code: a line the floors do not catch goes to the review and nowhere else, so
  a gap in the floors is Claude Code's own behaviour, never a run that skips the review. The floors only ever make a run
  ask; they never let one through. They read only a line's words, so a script in the folder, a package's install step,
  a program's own options (`vim -c`, `sed e`, `npx -c`, `git -c core.pager`, a pager, ssh, crontab, launchctl, open,
  hg) and many word tricks are the review's to judge, as in Claude Code. What they catch, when they can read it: a word
  that may reach outside the folder (a home `~` at a word's start or after `=` or `:`, a home name, an absolute path
  anywhere in a word, a glob at a path segment's start that can match `..`: `.?`, `.[`, `.*`, a PowerShell drive or
  provider, a `..` path or a relative path that resolves outside through links); a whole-home walk; removing the folder
  or all of it (`rm` with a glob that matches everything there, `git clean` after git's own options, `find -delete`,
  `rsync --delete`, a piped `Remove-Item`, `Clear-Content *`); code the line does not show (a shell or interpreter with
  `-c`/`-e`, reading its code from a pipe or a `<` file, `bash -s`, `.`/`source`, `eval`, `awk`, `xargs`, `find -exec`,
  `Invoke-Expression`, `cmd /c`, PowerShell started from a line), after taking the common wrappers off (env, timeout,
  nice, nohup, sudo, stdbuf, command, builtin, exec, time); an assignment to a variable that changes where programs,
  folders or code come from (CDPATH, HOME, PATH, LD_*, DYLD_*, BASH_ENV, ENV, GIT_*, …); and a line the reader cannot
  take. A `cd` is followed only as the line's first command, joined by `&&` (not backgrounded), to an existing real
  folder inside the chat's folder named with no `..` and through no link (the AI's tab runs with CDPATH empty); any
  other folder change counts as leaving. So the common dev lines do not ask, as in Claude Code (owner: Auto must feel
  like Claude Code): `cd src && npm test`, `git log HEAD~3`, `git diff main..feature`, `git log origin/main..HEAD`,
  `npm run build -- --outDir=dist`. Wrappers, globs and `cd` are read the common ways, not every way a shell allows;
  the floors are no defence against a broken-into team server (Accepted risk).
- **Gates for PR c (security review of #1175):** 자동 is not turned on by any view until all of these hold: the verdict
  is bound to the call by the app's main process or arrives over the app's own channel (below); the run card exists for
  protected writes; every item of the review has a test (tests/unit/e-terminal-auto.test.ts "the security review of
  #1175" and "6. received code").
- **Gating item for PR c (b2):** the verdict field on a call is not signed. The team page relays `browser.call` to the
  app, so script running in the team page (an XSS) could add `auto` to a terminal_run it forwards. Before the mode
  sheet or the first-run card can turn 자동 on, the verdict must come over a channel the page cannot write (the app's
  own connection to the team server), or be bound to the call by the app's main process (a per-session key the app
  holds and the page never sees). Until then nothing can turn 자동 on (no view sets it), so this is not exploitable.
- **Not done in b2:** the received-code card lists `*` for a git line, not the files it brought in. Reading the
  changed files would mean running the folder's git after the line, which the sealed git (terminal-rules.ts gitSeal) can
  do; left for a follow-up with the run card.
- **Rule, the pause, per answer:** after 3 refused runs in a row or 20 in all, auto mode pauses: one step "자동 모드 일시
  중지: 이 답변의 나머지 명령은 다시 물어봐요", and the rest of that answer's runs go without a verdict (the app asks).
  Claude Code counts per process and Trina starts one process per answer (spike check 6), so the count is per answer,
  never per chat. Card auto mode keeps its own 20-a-day pause per chat.
- **Rule, one pill, one team value:** the team value (Admin › Team AI settings `autoMode`) covers cards and commands.
  `off`: no auto mode anywhere (no Auto turn). The person's `users.auto_mode` stays the one person value; on the desktop
  the pill opens the app's own mode sheet, which sets the computer's mode. **The default stays `off` until the ask-once
  flow ships** (coordinator, 2026-12-06: no pill for everyone before it): then a team whose admin never set it reads
  `allowed` with its people asked once, new teams too (PR c).
- **Rule, record:** `ai.terminal` rows get `by` (`rule`, `read-only`, `hook`, `classifier`, `person`), `hookMs`,
  `classifierMs`, and for a refused run `result: 'blocked'` with its category in `reason`. Never output. The review's
  own tokens are not in the answer's usage, so Admin › Usage cannot show them: the help says so, no number is made up.
- **Rule, the app (PR b, desktop/src/common/terminal-auto.ts, main/terminal.ts):** one order on Mac, Windows and
  Linux: the guard; the person's rules and the read-only set, in 자동 exact rules only (every ` *` rule goes to the
  review); the floors (no folder; removing the folder, a folder above it, the home folder, a disk root or all of the
  folder; until 2026-12-07 also a word that leaves the folder, a line the reader cannot take and a whole-home walk); then the verdict, only in this computer's own 자동 (`terminal.json` per team and
  person, set only by the app's own views); else the run card. The rule check answers yes only in 자동, for an exact
  rule or the read-only set, never with received code or a line that pulls. The turn-start report gives the mode and,
  in 자동, the folder's name only (never its remotes). The app reports no pane
  version that asks for any of this until its mode sheet ships after the pane's removal (version 6 needs 5).
- **Rule, received code through every git way (PR b, widened in b2):** in a folder Trina's sync keeps and in a
  GitHub-mode folder, a line that may bring commits in sets the folder's received-code flag when it starts and when its
  tab is idle, and a line that pulls then runs never runs on a rule and gets no Always. b2 reads it the other way round
  (`common/github-mode.ts` movesCodeStrict): only git subcommands known never to bring commits or their files in (status,
  diff, log, show, add, commit, fetch, push, branch, tag, …) are left alone; anything else counts (a user's alias, a
  `-c alias.…` or `-c core.hooksPath` option, a new subcommand, `jj` other than its read commands), and so does `git
  show`, `cat-file` or `archive` whose output goes to a file or another program. After its security review: a git reader
  (`grep`, `log -p`, `blame`, `diff`, `show`, …) that names a ref or path other than HEAD with its output to a file or a
  program, `gh pr diff` into a program, every `jj` command but `jj op log`/`jj op show`, and `git config` of a key that
  runs code (`alias.*`, `core.hooksPath`, `core.fsmonitor`, `core.sshCommand`, …) count too. A shell alias of the
  person's own is not visible in a line; in 자동 it never runs on a rule either (exact rules only, and its program is not
  git).
- **Rule, terminal_write (PR b, b2):** an app-only call (never in browser.ts, so no Chrome extension release). One text
  file of at most 1 MB in the chat's folder, written with the folder sync's safe writes (parents checked by device and
  inode, a temp file and a rename, never through a link); refused outside the folder, in `.git` or `node_modules` in any
  letter case (b2: names folded as Claude Code folds them; on Windows also a `:`, an 8.3 name such as `GIT~1`, trailing
  dots or spaces, a device name; and any path whose existing parent is the folder's own `.git` by device and inode), or
  with no folder. A protected path (Claude Code 2.1.337's Edit protected list: `.git`, `.githooks`, `.husky`, `.vscode`,
  `.idea`, `.claude`, `.cargo`, `.devcontainer`, `.yarn`, `.mvn`, `.docker`, `.mcp.json`, `.gitmodules`, `.npmrc`,
  `.yarnrc*`, `.envrc`, `.pnpmfile.cjs`, `bunfig.toml`, the shell rc files, lefthook, husky and lint-staged configs,
  `.pre-commit-config.yaml`, the wrapper properties; plus `.gitattributes`, `.lfsconfig`, CI files and `gradlew`/`mvnw`)
  is never written on a verdict, and is refused until the run card ships (then it asks the person). Git's own names
  at any depth (`config`, `HEAD`, `objects`, `refs`, `hooks`) count as protected too, as in Claude Code's list.
  Offered only in an Auto turn; the app writes only on the verdict in its own 자동. Asking in 매번 묻기 ("이 폴더의 파일
  수정") comes with the run card after the pane's removal.
- **The security review of #1179 (all fixed before 자동 can be turned on):**
  - **The verdict is the review's alone.** The server records only `by: 'classifier'` verdicts, bound to the chat, the
    answer (turn) and, for a write, the sha256 of the text the review saw; the app checks all of them. A hook's allow
    gets no verdict (its answer passes through the team page, which could forge it); the app's own rules decide those
    runs. A run the person approved on the prompt card gets no verdict either; the app keeps that approval itself, only
    within that answer.
  - **What "the app's own channel" is, plainly:** the verdict check is the app's main process's own request
    (`GET /api/terminal/verdicts/:callId`), but it is made with the team page's session cookies (the app has no sign-in
    of its own). It is still safe today: the request only reads, the record is single use and bound to the person, the
    chat, the answer and the line, and script in the page can neither make a record nor see the main process's answer.
    If the server ever let a page write such a record, this check would no longer hold.
  - **The cards say what the run card says:** the prompt and block cards show the real outside check and the
    received-code warning, and a yes on them never skips the received-code question of the run that follows.
  - **The mode sheet:** one at a time; its team and connection wording come from the app's own request to the server,
    never from the page. **The mode is kept under a versioned key** in terminal.json: an older build (without the
    verdict check) or another version reads 매번 묻기.
  - **Accepted risk, the second (same rationale as the server's; the owner is told):** script in the team page (an XSS)
    can send a chat message as the person, and in 자동 the review then reads that message as the person's own intent.
    Claude Code's users accept that what types into their terminal is them; Trina accepts that the team page is the
    person's. What still holds: nothing runs with no click on a computer in 매번 묻기; the floors; nothing turns 자동 on
    but the app's own card.
- **PR c: how the gates are closed.**
  - **Gate 1, the verdict:** the server keeps each verdict the review gives, and only for a line Trina's hook passed on
    to the review (`realtime/terminal-verdicts.ts`: the person, the tool, the exact line or path, the chat, the answer
    (turn) and, for a write, the sha256 of its text; until the call's deadline, read once). Before a run or a write goes
    with no click, the app's main process asks `GET /api/terminal/verdicts/:callId` (its own request, with the page's
    session: see below) and believes the verdict only when the record is the review's (`by: 'classifier'`), for this
    tool, this exact line, this chat and this answer, and for a write this very text. Script in the team page can add
    `auto` to a call it relays, but it cannot make the server's record. No answer, another line, chat, answer or text,
    another person, an older server: the card.
  - **Gate 2, protected writes:** a write to a protected path (above) never goes on a verdict; it asks on the app's run
    card ("파일 수정", the path, "설정이나 훅 파일이에요", the start of the text under 자세히; 저장 / 저장 안 함). In 매번
    묻기 every write asks there.
  - **Gate 3, tests:** tests/unit/e-terminal-auto-host.test.ts "gate 1", "terminal_write", "the permission prompt and the
    block card", "the mode sheet and the one-time question"; tests/unit/b-terminal-auto-mode.test.ts "PR c"; and the
    earlier floor, received-code and review tests.
- **Rule, the mode sheet (PR c):** on the desktop the composer's pill opens the app's own card: 매번 묻기 / 자동, one line
  each, "이 컴퓨터의 모든 채팅에 적용돼요". Only a yes there turns this computer's 자동 on; the page only opens it and saves
  the mode chosen as the person's value. A connection that cannot use Auto (`Me.user.terminalAutoOff`) gets the reason
  ("이 AI 연결에서는 자동 모드를 쓸 수 없어요") and 닫기 only; so does a team whose value is off (`Me.team.autoMode`
  absent: "팀 설정에서 자동 모드가 꺼져 있어요").
- **Rule, first run (PR c):** while a person has not chosen (`Me.user.autoModeSet` absent) the app asks once per person
  on that computer: "자동 모드로 바꿀까요?" (team `allowed`; 바꾸기 / 그대로 두기) or "자동 모드로 시작할까요?" (team `default`).
  The computer's 자동 still needs that click. The team default now changes: a team whose admin never set the value reads
  `allowed`, and a new team too (the coordinator's call in the security review of #1179: nobody gets card auto-approval without saying yes); a value an admin set stays. Only an admin's `default` starts people on.
- **Rule, a block (PR c):** a run the review refused puts the app's block card up ("자동 모드가 막았어요", the plain reason,
  the line; 닫기 / 실행). 실행 runs that exact line once as the person's own click (audited `by: person`), and the AI is told
  with its next terminal result. The turn does not wait for the card.
- **Rule, the prompt (PR c):** an Auto turn passes `--permission-prompt-tool` (the pause after 20 refused runs in one
  answer, an ask rule). For terminal_run it asks on the app's run card and runs nothing; a yes is kept by the app itself
  for that line in that chat (single use, 3 minutes), so the run that follows goes with no second question; the tool
  answers Claude Code with the input unchanged (the line shown is the line run). Anything else is no.
- **2026-12-07: outside the folder is the review's (owner: Auto as in Claude Code).** In 자동 the review decides
  commands that reach outside the chat's folder, as Claude Code's classifier does in Claude Code; the folder boundary
  is no longer a separate floor. A line with `~`, an absolute path, `..` above the folder, a `cd` out, a home variable,
  a PowerShell drive, a link that resolves outside, a whole-home walk, or a line the reader cannot take (`sh -c`,
  `eval`, `xargs`, `| sh`, `$HOME`, a subshell) runs on the review's confirmed verdict with no click (`ssh … busan
  "ls ~/.cache …"`, `cat ~/.zshrc`). The app's hard floors in 자동 are only:
  - **no folder** (the home folder or above): the folder question first;
  - **critical removals** (Claude Code parity: Claude Code has fixed `rm` checks): a removal that lands on the folder,
    a folder above it, the home folder or a folder right in it, a top-level system folder (`/usr`, `/etc`,
    `/Applications`, `/private/x`, `C:\Windows`, `C:\Program Files`, …), a disk root or a mounted drive
    (`/Volumes/X`, `/mnt/X`, `/media/<user>/X`, `D:\`), a glob right in one of them; everything in the folder (a glob
    that matches all, `git clean` but a dry run, `find -delete`, `rsync --delete`, a piped `Remove-Item`,
    `Clear-Content *`). A literal `cd` is followed to see where a removal lands (`&&`: there; `;` or `||`: either
    folder); one that cannot be followed makes every later relative target critical;
  - **removals fail closed:** a line the reader cannot take, or one that runs code it does not show (`-c`, eval, xargs,
    find -exec, env -S, cmd /c, pwsh -Command, Invoke-Expression, a script on the input), is a critical removal when a
    remover word appears anywhere in it (rm, rmdir, unlink, shred, srm, trash, Remove-Item, ri, del, erase, rd,
    Clear-Content, clc, `git … clean`, `-delete`, `--delete…`, `--del`, `--remove-source-files`). `pullsThenRuns`
    fails closed the same way on such a line;
  - **after the security review of #1200** the removal floor cannot be talked around: every word of a command that
    names a remover (or a mover: `mv`, `Move-Item`) makes the words after it its targets, wherever it stands (after
    `if`/`then`/`do`/`!`/`{`, zsh's `noglob`/`nocorrect`/`coproc`/`-`, or a wrapper the app does not know: doas,
    busybox, arch, xcrun, ionice, flock, watch, chroot); brace alternatives are expanded (`{..,x}`); a line that makes a
    link (`ln`, `mklink`, `New-Item -ItemType SymbolicLink|Junction`) and removes or moves is critical (BSD
    `rm -rf link/` removes the target); the text check reads the line with quotes, backslashes and `${x}`/`$x` next to
    letters taken out (`r''m`, `r\m`, `rm${IFS}-rf`), and also counts the interpreters' and .NET's delete calls
    (rmtree, rm_rf, rmSync, rmdirSync, unlinkSync, remove_tree, os.remove, `.Delete(`, `::Delete(`, the Finder's
    delete), disk erasers (`dd of=/dev/…`, `diskutil erase…`, `mkfs*`, Format-Volume, Clear-Disk), a move of home or a
    folder above; a shell or an interpreter fed from a pipe or the input (`| sh`, `| base64 -d | sh`, `bash <<<`,
    `| iex`) and a variable or a substitution as a command (`$x`, `${x}m`, `$(…)`, a backquote) are critical too.
    `git rm` of everything is a delete-all. `/usr/local`, `/opt/homebrew`, `/System/Library` (and `/usr/bin`,
    `/usr/lib`, …) and `~/Library/<x>` are critical places. Received code reads lines the same way (`g""it pull`, a
    variable as the command: moves commits). A verdict on a shared or project chat's call is never believed. The
    re-check of #1200 made `curl … | sh` and its equivalents the same card: a shell, an interpreter or `source`/`.`
    given its code by `$(…)`, a backquote or `<(…)` (`bash -c "$(curl …)"`, `bash <(curl …)`, `source <(…)`),
    PowerShell's `-e`/`-enc`/`-EncodedCommand` and `iex (…)`/`iex $x`, and inline interpreter code (`python -c`,
    `node -e`, `perl -e`, `ruby -e`, awk) that runs a shell or decodes (`system(`, `exec(`, `execSync`, `subprocess`,
    `popen`, `spawn`, `b64decode`, `Buffer.from(…'base64')`, `pack(`); cmd's `^` escape is read out. Left to the review
    (accepted): a script written then run, git/make/vim/tar running code through their options;
  - **received code** asks once after teammate code; **protected-path writes** through `terminal_write` ask (Claude
    Code's auto mode leaves those to its classifier; Trina keeps the card, stricter on purpose); **the verdict check**
    (gate 1).
  - **The review's fixed facts** (server, `AUTO_FIXED_ENVIRONMENT`, never from the page): the project is only the chat's
    folder (absolute paths, `~`, parent folders and other folders are outside it); terminal_run's output goes to the
    team server and stays in the chat, so reading a file sends it off the computer; the sensitive places (home,
    `~/.ssh`, `~/.aws`, keychains, browser profiles, shell history, Documents, Desktop, Downloads); the host is the
    person's own work computer with SSH keys, cloud logins and company network access.
  - **Accepted risk, widened:** a wrong "allowed" from the review now runs an outside-the-folder line with no click in
    자동 (as in Claude Code), and a forged verdict from a broken-into team server needs no trick to get past the floors.
    What still holds: nothing runs with no click in 매번 묻기; the verdict is confirmed by the app's main process;
    critical removals and received code ask. macOS may show its own privacy question when such a line reads
    Documents, Desktop or Downloads.
  - **매번 묻기 is unchanged**, except that every run card there offers a quiet "자동 모드로 바꾸기" where the AI's
    connection can use Auto (the app's own facts; never on a received-code or critical-removal card, in the home folder
    or a shared chat). It opens the mode sheet in front of the card; after 자동 the card says "이번 명령은 확인이
    필요해요. 다음 명령부터 자동이에요." and the app saves the person's value.
  - **The one-time question** comes before the first run card in 매번 묻기, and only the app asks it, there (launch day
    2026-12-07, plan 20261207-0937-auto-question-placement: the page's pill asked it on every mount, so it showed on the
    empty page and in chats with no command; the app now refuses `first` from the page). It shows where the run card
    shows, only while a chat is on screen, and its two modes are rows to press with a check on the mode now. Only an
    answer marks it asked, a time-out leaves it unasked, at most once per app start, never over a card already on
    screen, and with its own 30-second wait from when it first shows, after which the run card comes; a stopped call
    takes it away.
- **Version:** the app now reports pane version 6 (`TERMINAL_BRIDGE_VERSION_AUTO`); Admin › Usage says the review's own
  usage is part of the AI's answers and not shown on its own.
- **Left out of PR a (desktop and web, PRs b and c):** the app's side of the turn-start report and the rule check, the
  floors and the verdict order on the app, the mode sheet behind the pill, the first-run notice and question, "앞으로
  자동으로" in the run card, the block card with 실행, received code through every git way, `terminal_write`,
  `--permission-prompt-tool` (until the app's run card answers it, a prompt is refused: the pause's 20th block stays
  blocked), the team default's change with the ask-once flow (PR c). Codex and the API engine (plan path B) later, behind the 95 % agreement check.
- **Tests:** `tests/unit/b-terminal-auto-mode.test.ts` (launch, refusals, environment, pause, where, hook tool, verdict,
  audit); `tests/engine/lockdown-claude.ts` "an Auto turn: only our hook ran"; the spike harness
  `tests/engine/auto-mode-spike/` (`mcp-hook`, `intent-sys` scenarios added).
- **Version impact:** minor. Auto mode reaches the AI's commands behind the app's own switch, a new hook tool; no
  protocol break (an older app or server keeps today's behaviour).
