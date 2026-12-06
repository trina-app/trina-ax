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
  is letters, digits, space, `.`, `_` and `-` only (at most 40), and no remote with `%` or invisible characters goes in;
  `terminal_check` is a reserved name only Trina's own tool may carry.
- **Rule, the review's facts:** Claude Code reports the team server's chat folder as its working directory, home and git
  state. Each Auto turn passes `autoMode.environment` in the inline settings, after `$defaults`: where commands run (the
  person's computer), the chat folder's name, its remotes from `.git/config` and its visibility as the app reports them.
  A remote goes in only when it is a plain address (no spaces, no words, no user part on https, no password); a name is
  one quoted line. `autoMode` never comes from a project file.
- **Rule, the verdict:** a `terminal_run` that reaches the server in an Auto attempt carries `auto: { verdict:
  'allowed', by: 'hook' | 'classifier' }` to the app. The app runs it with no click only while its own mode on that
  computer is 자동, and only below its floors (received code asks once, never leaving the folder, never a whole-home
  walk, critical-path removals, no folder: the folder question first). Else, or with no verdict (an older or self-hosted
  server, an error, a time-out): the run card, as today.
- **Accepted risk (owner):** the team server holds the engine, so a team server broken into, or a self-hosted server
  changed on purpose, can send a forged "allowed" verdict and a command runs on the person's computer with no click,
  as Claude Code's users accept that its own process decides. What holds even then: the app honours a verdict only in
  its own 자동 mode, which only the app's own views turn on; every floor applies before any verdict.
- **Rule, the pause, per answer:** after 3 refused runs in a row or 20 in all, auto mode pauses: one step "자동 모드 일시
  중지: 이 답변의 나머지 명령은 다시 물어봐요", and the rest of that answer's runs go without a verdict (the app asks).
  Claude Code counts per process and Trina starts one process per answer (spike check 6), so the count is per answer,
  never per chat. Card auto mode keeps its own 20-a-day pause per chat.
- **Rule, one pill, one team value:** the team value (Admin › Team AI settings `autoMode`) covers cards and commands.
  `off`: no auto mode anywhere (no Auto turn). The person's `users.auto_mode` stays the one person value; on the desktop
  the pill opens the app's own mode sheet, which sets the computer's mode. **The default stays `off` until the ask-once
  flow ships** (coordinator, 2026-12-06: no pill for everyone before it): then a team whose admin never set it reads
  `allowed` with its people asked once, and a new team starts at `default` (PR c).
- **Rule, record:** `ai.terminal` rows get `by` (`rule`, `read-only`, `hook`, `classifier`, `person`), `hookMs`,
  `classifierMs`, and for a refused run `result: 'blocked'` with its category in `reason`. Never output. The review's
  own tokens are not in the answer's usage, so Admin › Usage cannot show them: the help says so, no number is made up.
- **Rule, the app (PR b, desktop/src/common/terminal-auto.ts, main/terminal.ts):** one order on Mac, Windows and
  Linux: the guard; the person's rules and the read-only set, in 자동 exact rules only (every ` *` rule goes to the
  review); the floors (no folder; a word that leaves the folder: `~`, `$HOME`, `..`, an absolute path outside, a `cd`
  out, or a line the reader cannot take; a whole-home walk; removing the folder, a folder above it, the home folder, a
  disk root or all of the folder); then the verdict, only in this computer's own 자동 (`terminal.json` per team and
  person, set only by the app's own views); else the run card. The rule check answers yes only in 자동, for an exact
  rule or the read-only set, never with received code or a line that pulls. The turn-start report gives the mode and,
  in 자동, the folder's name and its `.git/config` remotes (read as text, credentials out). The app reports no pane
  version that asks for any of this until its mode sheet ships after the pane's removal (version 6 needs 5).
- **Rule, received code through every git way (PR b):** in a folder Trina's sync keeps, a line that brings commits in
  (pull, merge, rebase, reset, checkout or switch, cherry-pick, revert, am, apply, stash pop/apply, submodule, ...; the
  GitHub-mode list, `common/github-mode.ts` movesCode) sets the folder's received-code flag when it starts and when its
  tab is idle, and a line that pulls then runs never runs on a rule and gets no Always, as in GitHub-mode folders.
- **Rule, terminal_write (PR b):** an app-only call (never in browser.ts, so no Chrome extension release). One text
  file of at most 1 MB in the chat's folder, written with the folder sync's safe writes (parents checked by device and
  inode, a temp file and a rename, never through a link); refused outside the folder, in `.git` or `node_modules`, or
  with no folder. Offered only in an Auto turn; the app writes only on the verdict in its own 자동. Asking in 매번 묻기
  ("이 폴더의 파일 수정") comes with the run card after the pane's removal.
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
