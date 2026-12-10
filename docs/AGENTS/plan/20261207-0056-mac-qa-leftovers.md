# Leftovers from the Mac QA of the pane removal and Auto mode

- Date (UTC): 2026-12-07 00:56
- Branch: `fix/mac-qa-leftovers`
- Status: done
- Where: desktop (folder panel), web (Auto mode pill), server (refusal reading, Auto turn prompt, run step words),
  shared (terminal_run description). Why: what the Mac QA of dev bb1b04b65c found that #1184 did not fix.
- Version impact: patch. Bug fixes of features not released yet; no API change.

## Goal

The folder panel never hides its last rows, the composer's pill says the real mode at once and in shared chats, an
answer in words is never called "the AI did not answer", and the AI in Auto never promises an approval card.

## Scope

In:

1. Folder panel cut off at the bottom in Korean (shot s2-ko-08-panel): the panel's page reports its height only on a
   render, so content that grows afterwards (text that wraps again when the view takes the panel's width, a late font)
   left the view too short. The page watches its rows (ResizeObserver, window resize) and asks again; a capped panel
   scrolls and its rows never shrink (`flex-shrink: 0`). Desktop e2e in all 6 languages: whole when there is room,
   scrolls in the smallest window, content that grows later still shows whole.
2. Pill lag after choosing 자동 on the sheet: the pill takes the sheet's answer at once; the app's chip confirms it.
3. Pill in a project or shared chat said 자동 although commands never run in Auto there (`AUTO_IN_SHARED_CHATS`): in
   the desktop app it says 묻기 there with the tooltip "공유·프로젝트 채팅에서는 자동 모드가 꺼져 있어요" (6 languages); a
   press shows the same line instead of the sheet.
4. "AI가 이 요청에 답하지 않았어요" under an answer in words: the server log of the QA turn shows Claude Code's own
   "safeguards stopped the response above · continuing once with that noted" and a second model that answered. The
   parser marked the turn refused at the first stop. Now a stop that Claude Code continued past with an answer in words
   is no refusal (no notice, no retry); a stop with nothing after it still is.
5. "승인 요청이 뜨면 허용해 주세요" before a run in Auto: an Auto attempt's instructions get one line (no card before a run;
   only a stopped command brings one), and terminal_run's description names Auto next to Always allow.
6. Screen basics LOW: a run step said "— 팀 변경 0개 받음 · 0개 올림" when nothing synced: no counts when both are 0.

7. Mac re-check after #1184 (rc- shots): the step's output ended with zsh's `%` mark for output with no last newline:
   the AI tab's zsh sets `PROMPT_EOL_MARK=''`. The panel check also runs with the Change / Unlink row present and with
   the panel first drawn in a view a small panel left short.
8. Run card at the 900 px window: the card already takes the composer box's left edge and width (pinned by a unit
   test at 900 wide); the wide card in the shot came from a composer box left from a wider window, which #1184 (F5a)
   places again when the box moves.

Out (checked, not changed): the AI's Korean note in an English card (the AI wrote the chat's language while another
session switched the account's language); the solo chat's sync question (the sync feature, not this change).

## Checks

`bun run typecheck`, `bun run check:prepush`, unit tests of engine, terminal auto mode and shared terminal, desktop e2e
`terminal.spec.ts` with one worker, all on Bun 1.3.12.
