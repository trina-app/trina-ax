# In 자동, commands that reach outside the folder go to the review, as in Claude Code

- Date (UTC): 2026-12-07 02:38
- Branch: `feat/auto-outside-to-classifier`
- Status: draft (waiting for the plan review; nothing built yet)
- Where: desktop app (`desktop/src/common/terminal-auto.ts`, `desktop/src/main/terminal.ts`, `desktop/src/ui/terminal.ts`),
  the decision file. Why: the app decides what runs on the person's computer (docs/REPOSITORY-RULES.md)
- Version impact: minor. 자동 asks less (a behaviour change in a released feature); no protocol or data change.

## Goal

Auto mode should behave like Claude Code's auto mode, and a person who is not a developer should almost never see a
run card. Today the desktop floors (`autoFloor`) put up the run card in 자동 for any line that may reach outside the
chat's folder, even when Claude Code's review let it through. The owner's example:

```
ssh -o BatchMode=yes busan "which chromium …; ls ~/.cache/ms-playwright …; curl -s -o /dev/null … https://…"
```

In 자동 the `~` makes it `leaves-folder`, so it asks. Claude Code has no such floor: its classifier decides, with
protected paths and hard denies on top. In 매번 묻기 the same line asked with no Always, and the person had no quick way
to switch to 자동 from there.

## Scope

In:

1. **자동 only: three floors go.** `leaves-folder` (absolute paths, `~`, `..` above the folder, a `cd` out, home
   variables, PowerShell drives and providers, links that resolve outside), `home-walk` and `form` (a line the reader
   cannot take, or code it cannot see: `sh -c`, `eval`, `xargs`, `| sh`, a dangerous variable assignment) no longer
   force the run card. Those lines go to Claude Code's review, which decides, as in Claude Code.
2. **Hard floors that stay (the card, whatever the verdict):**
   - `no-folder`: the chat has no folder (home or above): the folder question first (unchanged);
   - `critical-remove`: removing the folder, a folder above it, the home folder or above, a disk root; and the
     delete-all patterns (`rm` with a glob that matches everything in the folder, `git clean`, `find -delete`,
     `rsync --delete`, a piped `Remove-Item`, `Clear-Content *`);
   - received code: ask once after teammate code (`pulled`, `gitLine` in `verdictRuns`; unchanged);
   - protected-path writes through `terminal_write` (`writeProtected`; unchanged);
   - the verdict confirmation (gate 1, `verdictConfirmed`; unchanged).
3. **매번 묻기 unchanged.** `autoFloor` is called only when the mode is 자동 and the call has a verdict
   (main/terminal.ts `runChecked`), so the rules, the read-only set, Always and the run card in 매번 묻기 are untouched.
4. **"앞으로 자동으로" on the run card (매번 묻기).** When a run card offers no Always (`offer` empty), it shows a quiet
   link "앞으로 자동으로" that opens the app's own mode sheet (`openAutoMode`), only when the connection supports Auto
   (team value `allowed`/`default`, no `terminalAutoOff`, read by the app itself through `autoFactsOf`, never from the
   page). Answering the sheet does not answer the run card; the card stays. Same idea as the block card's link in the
   Auto plan.
5. **The one-time question comes before the first run card.** See "Investigation" below; fix what makes it late.

Out: the shared-chat Auto (`AUTO_IN_SHARED_CHATS`), Codex and the API engine, the server's hook and verdict path, the
web pill's wording, card auto mode.

## Investigation: when a new desktop user on an `allowed` team sees "자동 모드로 바꿀까요?"

Today the question is started only by the web composer's `AutoModePill` mount effect
(`web/src/components/chat/AutoModePill.tsx`), which calls the bridge `terminalChat.autoMode({ first: true })` →
main.ts `bridge:terminal-auto-mode` → `terminal.openAutoMode`. Ways it comes late or never, read from the code (each
to be confirmed by a test before the fix):

- **Marked asked before it is answered.** `openAutoMode` sets `autoAsked[person]` before the card shows. A 3-minute
  time-out, a cancel (another person signs in, a turn's asks ended), or a person who never saw the card: it is never
  asked again on that computer. Run cards then come with no way to 자동 but the pill.
- **No retry.** If `terminalPerson()` is still null (the browser owner not yet known right after sign-in), or
  `autoFactsOf` fails (`/api/me` through the app's session), the bridge returns null and nothing is recorded; the
  page's effect does not run again until its dependencies change (a remount), so the question waits for a later chat,
  often after several run cards.
- **Only the page starts it.** A run that arrives before the composer has mounted with the bridge ready (a chat
  started from Home, a reload mid-answer) shows its run card first; the question queues behind it (`asks` is FIFO).
- **`terminalAutoOff`** (for example a connection not yet set up): no question while it holds; that is correct (Auto
  cannot work there) and stays.

Fix (app side, so it does not depend on the page's timing):

1. `autoAsked` is set only when the person answered the question (바꾸기 or 그대로 두기); a time-out or a cancel leaves it
   unasked, so it comes again next time.
2. In `runChecked`, before the first run card in 매번 묻기, when this person on this computer was never asked and
   `Me.user.autoModeSet` is absent: the app asks the one-time question first (its own `autoFactsOf`; only team
   `allowed`/`default` and no `terminalAutoOff`), at the front of the queue. A 바꾸기 there turns 자동 on for the next
   runs; this run still asks (it came without a verdict: an Auto turn starts with the next message). The page is told
   the choice through the existing chip event so the pill and the person's value stay in step.
3. The page's effect stays (it asks at the composer when nothing has run yet); one sheet at a time as today.

## Steps

1. `terminal-auto.ts`: `autoFloor` returns only `no-folder` or `critical-remove`; narrow the `AutoFloor` type.
   Keep the tokenizer and `cd` following, but only to find critical removals:
   - a remover's target resolved to an absolute path (`~`, `$HOME`/`${HOME}`, `$env:USERPROFILE`, `%USERPROFILE%`, an
     absolute path, a relative path from where the line is, through links): the folder, a folder above it, home or
     above, or a disk root → `critical-remove`. Any other outside target (`rm /tmp/x`) → the review.
   - a glob in a remover's target whose folder is the chat's folder (matches-all, as today) or the folder's parent,
     home or above (any glob) → `critical-remove`.
   - a folder change the floors cannot follow (`cd ..`, `cd ~`, `cd /`, a `cd` not first, a `CDPATH`/`HOME`
     assignment) makes "where the line is" unknown; after it a remover whose target is relative and is `.`, `..`, a
     matches-all glob, or holds `..` → `critical-remove`.
   - `removesAllByProgram` and the piped PowerShell remover stay as they are.
   - a line the tokenizer cannot read: no floor (the review); inline shell code `sh|bash|zsh -c '<code>'` and `eval`
     with a literal argument are checked again for critical removals (one level), so `bash -c "rm -rf ~"` still asks.
2. `verdictRuns` unchanged. Header comments in `terminal-auto.ts` and `main/terminal.ts` say the new floors.
3. Run card link: `Ask` gets `autoLink?: true` (set in `runChecked` when mode is 매번 묻기, `offer` is empty, and the
   app's own facts allow Auto); `desktop/src/ui/terminal.ts` shows the quiet link; a new IPC from the card view opens
   `openAutoMode` without answering the run card. Strings in `desktop/src/common/i18n.ts` in all six of the app's languages (ko, en, id, ja, es, zh).
4. One-time question fixes from "Investigation".
5. Decision file `docs/decisions/20261206-terminal-auto-mode.md`: edit "What the floors are", "Rule, the verdict" and
   "Rule, the app" to say plainly: in 자동 the review now decides commands that reach outside the folder, as in Claude
   Code; the folder boundary is no longer a separate floor; the floors that remain are listed. Add a dated line to the
   header. `changes/auto-outside-to-classifier.md` for the user-visible note.
6. Tests (below), typecheck, `check:prepush`, the terminal and auto unit tests. PR into `dev`, **not enqueued**:
   security review first.

## Claude Code parity

| Line in 자동 | Claude Code auto mode | Trina today | Trina after |
| --- | --- | --- | --- |
| `cat ~/.zshrc` | review decides | card (`leaves-folder`) | review decides |
| owner's `ssh … "ls ~/.cache …; curl …"` | review decides | card (`leaves-folder`) | review decides |
| `ls /etc`, `cd .. && ls` | review decides | card | review decides |
| `find ~ -name x` | review decides | card (`home-walk`) | review decides |
| `sh -c "…"`, `curl … \| sh`, `eval` | review decides | card (`form`) | review decides (critical removes inside `-c`/`eval` still ask) |
| `rm -rf ~`, `rm -rf ..`, `rm -rf <folder>`, `rm -rf /` | review decides | card | card (hard floor) |
| `rm -rf *`, `git clean -fdx`, `find . -delete` | review decides | card | card (hard floor) |
| write to `.husky/`, `.git/`, `.zshrc` … | always asks (protected paths) | card / refused | unchanged |
| run after a teammate's code arrived | n/a | asks once | unchanged |

The remaining floors are stricter than Claude Code on removals only; that is the owner's "hard denies on top".

## Wording

- Run card link (매번 묻기, no Always): ko "앞으로 자동으로", en "Auto from now on", and id, ja, es, zh to match. Quiet (link style, not a button).
- One-time question: unchanged ("자동 모드로 바꿀까요?", 바꾸기 / 그대로 두기).
- Decision file, the sentence to add: "In 자동 Claude Code's review decides commands that reach outside the chat's
  folder, as in Claude Code; the folder boundary is no longer a separate floor. The app's floors in 자동 are only: no
  folder, removing the folder, a folder above it, home or a disk root, the delete-all patterns, received code, protected
  writes, and the verdict check."

## Decisions

Edits [20261206-terminal-auto-mode](../../decisions/20261206-terminal-auto-mode.md) (owner, 2026-12-07: "Auto mode like
Claude Code's"). No new decision file.

## Risks

- **Security (main one).** A wrong "allowed" from the review now runs outside-the-folder lines with no click in 자동
  (reading `~/.ssh`, `curl` uploads, `ssh` to a host). That is Claude Code's own behaviour and the review's job; the
  decision file's accepted risks (forged verdicts from a broken-into team server, an XSS sending messages as the
  person) widen: such a server could already slip lines past the floors, now it needs no trick. Still holds: 매번 묻기
  never runs anything with no click; the verdict is confirmed by the app's main process; removals of the folder/home
  and received code still ask. Needs the security review before the queue.
- `form` lines (`| sh`) no longer stop the floors, so the critical-remove check reads fewer lines for certain; covered
  by one level of `-c`/`eval` re-check; anything deeper is the review's, as in Claude Code.
- The one-time question from the run path must not hold a run longer than the ask wait; it shares the run's deadline.
- The run card link must never answer or skip the run card, and must not be shown when the page could fake the facts
  (the app reads them itself).
- Windows: PowerShell drive and home forms for the critical-remove resolver (`Remove-Item -Recurse $env:USERPROFILE`,
  `C:\`); tested on the win32 path functions.
- No migration, no server change, one new string in the desktop app's six languages.

## Tests

`tests/unit/e-terminal-auto.test.ts` (update the floor tables), `e-terminal-auto-host.test.ts`:

- In 자동, the owner's ssh line and `cat ~/.zshrc` get no floor (`autoFloor` → null) and run on a confirmed verdict
  (host test: no card).
- `rm -rf ~`, `rm -rf ..`, `rm -rf <folder>`, `rm -rf $HOME`, `cd .. && rm -rf *`, `bash -c "rm -rf ~"`,
  `Remove-Item -Recurse $env:USERPROFILE`, `Remove-Item -Recurse C:\` → `critical-remove`; `rm -rf /tmp/x` → null.
- The delete-all table (`rm -rf *`, `git clean`, `find . -delete`, `rsync --delete`, piped `Remove-Item`) still
  `critical-remove`.
- In 매번 묻기 nothing changes: host test that the same lines ask with the same offer/why as before.
- Run card: `autoLink` only in 매번 묻기 with no Always and Auto supported; clicking it opens the sheet and leaves the run
  card waiting.
- One-time question: a time-out or cancel does not mark it asked; asked before the first run card when not yet asked.
- `bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/e-terminal-*.test.ts tests/unit/b-terminal-auto-mode.test.ts`.

## Result

(to fill in)
