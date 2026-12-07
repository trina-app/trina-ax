# Run card: ask like Claude Code and Codex (the AI's description, the app's risk lines, the command under 자세히)

- Date (UTC): 2026-12-07 02:39, revision 5 (owner decisions the same day; security review of #1210, round 1)
- Branch: `fix/run-card-plain-words` (rebased on dev after #1200)
- Status: in progress
- Where: desktop/ (the run card is the app's own view: `src/common/run-risk.ts` reads the line, `src/main/terminal.ts`
  puts the result on the question, `src/ui/terminal.ts` draws it, `src/common/i18n.ts` holds the 6 languages);
  shared/ (`terminal_run`'s `description` text tells the model the card shows it). Why: the card belongs to the
  desktop app; the tool's input text is shared (docs/REPOSITORY-RULES.md)
- Version impact: patch. The run card shows the same question in plainer words and names risks more exactly; no new
  feature, no protocol change.

## Goal

The owner: "사람이 이해할 수 있는 언어로 물어야지", then "클로드 코드, 코덱스를 따라서 하자". After #1172 the
card's title is a kind word ("명령을 실행해요") and its main content is the raw line. Revision 1–2 of this plan built
our own 37-kind sentence from the line; the owner chose instead to do what Claude Code and Codex do.

## What Claude Code and Codex show (checked 2026-12-07)

**Claude Code 2.1.337** (installed binary; docs code.claude.com/docs/en/permissions, its screenshot
`permission-prompt-bash-light.png`; the strings "This command requires approval", "Do you want to proceed?",
"Yes, and don’t ask again for: …", "Yes, and switch to auto mode" are in the binary), top to bottom:

1. the title `Bash command`
2. (a tip about auto mode, when it applies)
3. the model's `description` of the command, muted ("Run the test suite")
4. the exact command, whole, between two rules (`npm test`)
5. "This command requires approval" (or the reason the check asks)
6. "Do you want to proceed?"
7. options: `Yes` · `Yes, and don't ask again for: npm test *` · `Yes, and switch to auto mode` · `No`
8. "Esc to cancel · Tab to amend"

`description` is an optional Bash tool parameter the model writes; the prompt shows it as is.

**Codex CLI** (openai/codex `codex-rs/tui/src/bottom_pane/approval_overlay.rs`, `main` at 0d17a47212, 2026-12-02):

1. "Would you like to run the following command?"
2. `Thread: …` / `Environment: …` when they apply
3. `Reason: <italic text>`: the reason the request carries (the model's justification for an escalated command, or
   the sandbox's reason), when there is one
4. `$ <the exact command>`, syntax-highlighted, whole (a clipped header opens the complete command full screen)
5. options: `Yes, proceed` · `Yes, and don't ask again for commands that start with \`…\`` (or "… this command in
   this session") · `No, and tell Codex what to do differently`

Both: the model's words in plain language, then the exact command always visible, then Yes / don't-ask-again / No.
Neither adds a risk line of its own on this prompt.

## What changes (revision 4: the owner, "명령어 보여주는건 별로야. 우리는 비개발자 대상이니깐")

We follow Claude Code and Codex for the headline and the buttons. **One difference, for non-developers: the exact
command is folded under 자세히 for every kind** (a run, a blocked run, Claude Code's own prompt). The app's risk lines
carry the safety on the card's face instead.

1. **Headline = the AI's description** (`terminal_run`'s `description`, through `cardDescription()`, shellDescription's checks with a 100-character cut: one line,
   at most 100 characters, no `$TRINA_*` paths, nothing that reads like a command). No description, or one that reads
   like a command: the app's short kind words as today ("파일을 살펴봐요", `runWords`). The old muted "AI's note" line
   goes: the note is the headline now. Claude Code's own permission prompt in an Auto turn now passes the run's
   `description` too (server/src/chat/terminal-auto.ts), so that card has the same headline.
2. **The command is under 자세히**, closed by default. **자세히 opens by itself** when the line has two or more risk
   categories, or when the app could not read all of it (`unreadable`).
3. **The app's own risk lines**: `runRisks()` (desktop/src/common/run-risk.ts) returns every risk category of the
   line, most serious first; the card shows one line per category, up to 3. Categories, in order: whole home folder,
   runs a program straight from the internet (new), the app can't read all of it (new: `eval`, a base64-decoded blob,
   `-EncodedCommand`, `Invoke-Expression`, a program named by a variable, `$(…)` or a glob), administrator rights,
   deletes, sends data out, another computer (new, split from "sends"), installs, outside the folder, and "changes
   files in the folder" only when nothing else is said. Each line names the concrete thing the app read, each value
   in its own mono chip under the sentence: the files deleted, the host a download or upload goes to, the other
   computer, the paths outside the folder (the home folder named in words, never `~`). Values are cleaned (control,
   format and line/paragraph separator characters out, spaces collapsed, at most 2 combining marks in a row, at most
   40 characters cut in the middle so the extension stays, at most 3 then "외 N개"); hosts come from WHATWG `URL`
   (ASCII/punycode, never the path, user or password).
   Reading (the reviewed rules from the plan review of revision 1–2): the rules' quote-aware `tokenize()` (POSIX) and
   `psLine()` (PowerShell, aliases resolved); every pipe stage read on its own (a download piped into any interpreter:
   sh, bash, zsh, python, node, perl, ruby, php, osascript, pwsh, cmd, iex, `source`; a download only read by `jq`
   is not); wrappers unwrapped (sudo, doas, pkexec, env, time, nohup, exec, command, builtin, nice, ionice, stdbuf,
   caffeinate, timeout, flock, setsid, busybox, xargs, parallel, watch); `find -exec` and `sh -c '…'` / `su -c '…'`
   read inside; `curl -o x.sh … && bash x.sh` and `git clone … && make`/`./install…` count as "runs a program from the
   internet". A line the readers refuse falls back to a rough reading (split at separators and pipes, quotes off the
   ends of words, wrappers still unwrapped) plus patterns for `bash -c "$(curl …)"` and `iex (iwr …)`, so a risk is
   never lost to a parse failure.
4. **Buttons**: unchanged, Claude Code's order and words (Don't run · Always allow · Run).
5. **Folder line**: "Site 폴더에서" / "홈 폴더에서" (already); in 자세히 the Always rule's folder is written with "홈 폴더"
   in place of `~`. Long-running line: "실행하면 응답이 끝나도 계속 돌아가요." only for long-running lines.
6. **Why no Always**: a run asked because it touches files outside the folder says so plainly ("폴더 밖을 건드려서
   매번 물어봐요."). The only Auto mention stays #1200's "자동 모드로 바꾸기" link.
7. **The tool's text**: `terminal_run`'s `description` now says the computer's approval card shows it as its title, so
   the model should always write it as a short plain phrase in the user's language.

Dropped from revision 2: the 37-kind sentence builder and its bullets. Dropped from revision 3: the command always
visible on the face.

## Decisions

`docs/decisions/20261207-run-card-follows-claude-code.md`: the card follows Claude Code and Codex (the model's
description as the headline, their button order), except that the command is folded under 자세히 for non-developers.
It replaces #1172 review B1 ("the headline is the app's own words, never the AI's" and "the command is always visible
as one mono line") with "the AI's description, plus the app's own risk lines naming the concrete thing, plus the
command one click away, opening by itself when risks pile up or the app cannot read the line". **Changes B1: needs the
security reviewer's OK before merge.**

## Risks

- B1: the description comes from the model, which the server or an injected prompt can steer; it can say "Show the
  files" over `rm -rf`. With the command folded, what holds is only the app's own reading: the risk lines never come
  from the description, name the concrete files/hosts/computers/paths, and 자세히 opens by itself for 2+ categories or
  an unreadable line. A line with no risk category (a plain read, a build) can carry a misleading headline with
  nothing on the face to contradict it; the decision file states this trade-off for the security review.
- `runRisk` output changes: `curl … | sh` and `iwr … | iex` were risk null on dev; now "runs a program from the
  internet". ssh is "another computer" instead of "sends data". "Changes files" is no longer said next to a more
  serious risk. Nothing about what runs without a click changes (that is the rules').
- Windows parity: PowerShell lines are read with `psLine`; unit tests cover both.
- No migration, no protocol change (the prompt call's extra `description` is ignored by older apps). Phone not
  affected (desktop-only card).

## Tests

`tests/unit/e-run-risks.test.ts` (the owner's ssh line, common POSIX and PowerShell lines, the review's tricky lines:
`r''m -rf src`, `find . -exec rm {} \;`, `/bin/r?`, `curl … | bash`, `iwr … | iex`, `-ec`, a padded line with the risk
last, a line the tokenizer refuses, values and hosts cleaned), `tests/unit/e-run-card.test.ts` updated, the desktop e2e
that read the card's line now read it under Details, `desktop/e2e/run-card-plain-shots.spec.ts` (6 example cards, ko
and en, dark and light; `MYCEL_E2E_SHOTS=1` only), `bun run typecheck`, `bun run check:prepush`, desktop e2e with one
worker.

## Revision 5: fail closed (security review of #1210, round 1)

The review showed that listing dangers can't be complete while the command is folded (compound syntax, interpreter
one-liners, `pwsh -c`/`cmd /c`, upload flag forms, git's global options, env and alias tricks). So:

1. **Checked, by an allow-list** (`runCheck` in desktop/src/common/run-risk.ts): a line is checked only when every
   part is the rules' read-only set (`decide` on that part alone), an exact Always rule of the person, the project's
   build/test/lint/dev scripts, an install of exactly the lockfile (`npm ci`, `--frozen-lockfile`, …), or git
   status/diff/log/show/add/commit with no global options. Read with tokenize/psLine; only safe assignments in front;
   redirects only to /dev/null or another output.
2. **Unchecked lines**: the muted line "앱이 이 명령을 다 확인하지 못했어요" and 자세히 opens by itself; specific risk
   lines still show on top.
3. **The label** "AI가 설명한 내용이에요" / "Described by the AI": muted app text under the headline, outside it.
4. Review fixes: outside paths always looked for (`$HOME`, `${HOME}`, `%USERPROFILE%`, `$PROFILE`, `$env:APPDATA`, UNC,
   the registry) and listed first; upload flags in their `=` and attached forms; git's global options skipped before
   the subcommand; the host named for push, nc, socat, ftp, ssh with input; hosts as ASCII, long ones cut from the
   left; the description cleaned (combining marks, leading symbols/emoji, "[Run]"-like text; invisible-only or a copy
   of the card's own sentences falls back); the rough reader skips the shell's keywords (`if`, `for`, `{`, `case`),
   and reads `pwsh -c`, `cmd /c`, `env -S`.
5. "The app can't read all of it" is no longer a risk line: it is the unchecked line.

Tests: `tests/unit/e-run-card-probes.test.ts` runs every probe line of the review
(`tests/unit/fixtures/run-card-probes.txt`, 500+ lines): each comes out unchecked (Details opens), with specific risk
lines where seen; everyday lines (npm test, ls, git commit, npm ci, …) come out calm.

## Result

(Filled in at the end.)
