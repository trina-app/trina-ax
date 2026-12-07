# Run card: ask like Claude Code and Codex (the AI's description, the command, the app's risk lines)

- Date (UTC): 2026-12-07 02:39, revision 3 (owner decision the same day)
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

## What changes

1. **Headline = the AI's description** (`terminal_run`'s `description`, through `shellDescription()`: one line, at
   most 60 characters, no `$TRINA_*` paths, nothing that reads like a command). No description, or one that reads like
   a command: the app's short kind words as today ("파일을 살펴봐요", `runWords`). The old muted "AI's note" line goes:
   the note is the headline now.
2. **The exact command stays visible** in mono under the headline, as in both tools. A plain line wraps up to 4 lines
   with the whole line under 자세히 (as today). **A risky line is shown whole**: wrapped, never clamped or cut.
3. **The app's own risk lines** (our two safety extras, because the description comes from the model): `runRisks()`
   returns every risk category of the line, most serious first; the card shows one line per category, up to 3, under
   the command. Categories: whole home folder, runs a program straight from the internet (new), administrator rights,
   deletes, sends data out, another computer (new, split from "sends"), installs, outside the folder, changes files,
   and "the app can't read all of it" (new, only for `eval`, base64-decoded input to a program, `-EncodedCommand`, a
   variable or `$(…)` as the program). A value the reading found (the files deleted, the host, the computer) follows
   the sentence in its own mono span, cleaned (control/format/separator characters out, spaces collapsed, at most 40
   characters cut in the middle, at most 3 names then "+N").
   Reading (from the plan review of revision 1–2, kept): the rules' quote-aware `tokenize()` (POSIX) and `psLine()`
   (PowerShell), every pipe stage read (a download piped into any interpreter: sh, bash, zsh, python, node, perl,
   ruby, osascript, pwsh, cmd, iex, `source`), wrappers unwrapped (sudo, env, xargs, timeout, nice, nohup, stdbuf,
   caffeinate, flock, watch, setsid, busybox, builtin, command, exec), `find -exec` read one level deep, `bash -c '…'`
   / `ssh host '…'` read inside. A line the readers refuse falls back to today's rough reading, so a risk is never lost
   to a parse failure. `curl -o x.sh … && bash x.sh` and `git clone … && make`/`./install…` count as "runs a program
   from the internet".
4. **Buttons**: unchanged, Claude Code's order and words (Don't run · Always allow · Run).
5. **Folder line**: "Site 폴더에서" / "홈 폴더에서" (already); in 자세히 the folder of the Always rule is written with
   "홈 폴더" in place of `~`. Long-running line: "실행하면 응답이 끝나도 계속 돌아가요." only for long-running lines.
6. **Why no Always**: a run asked because it touches files outside the folder says so plainly ("폴더 밖을 건드려서
   매번 물어봐요."). The only Auto mention stays #1200's "자동 모드로 바꾸기" link.
7. **The tool's text**: `terminal_run`'s `description` now says the computer's approval card shows it as its title,
   so the model should always write it as a short plain phrase in the user's language.

Dropped from revision 2: the 37-kind sentence builder, bullets, the folded-by-default command, Korean particle rules
for built sentences.

## Decisions

`docs/decisions/20261207-run-card-follows-claude-code.md`: the card follows Claude Code and Codex. It replaces #1172
review B1's "the headline is the app's own words, never the AI's" with "the AI's description, plus the app's own risk
lines, plus the visible command", as Claude Code does. **Changes B1: needs the security reviewer's OK before merge.**

## Risks

- B1: the description comes from the model, which the server or an injected prompt can steer; it can say "Show the
  files" over `rm -rf`. What holds: the exact command is always on the card face (whole for risky lines), and the
  risk lines come only from the app's own reading of the command, never from the description. This is the same trust
  model as Claude Code's and Codex's prompts.
- `runRisk` output changes: `curl … | sh` and `iwr … | iex` were risk null on dev; now "runs a program from the
  internet". ssh is "another computer" instead of "sends data". Nothing about what runs without a click changes.
- Windows parity: PowerShell lines are read with `psLine`; tests cover both.
- No migration, no protocol change. Phone not affected (desktop-only card).

## Tests

`tests/unit/e-run-risks.test.ts` (the owner's ssh line, common POSIX and PowerShell lines, the review's tricky lines:
`r''m -rf src`, `find . -exec rm {} \;`, `curl … | bash`, `iwr … | iex`, padded lines with the risk last, values
cleaned), `tests/unit/e-run-card.test.ts` updated, desktop e2e screenshots of 6 cards in ko and en, `bun run
typecheck`, `bun run check:prepush`, desktop e2e with one worker.

## Result

(Filled in at the end.)
