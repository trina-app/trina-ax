# Welcome first run without AI: honest words and a visible notice

- Date (UTC): 2026-12-07 15:13
- Branch: `fix/welcome-first-run-honest`
- Status: done
- Where: web (Welcome steps, team files step, invite message, Home composer). Why: launch QA on 0.44.0 walked a fresh
  team without AI and found four confusing spots.
- Version impact: patch, wording and small UI fixes in the first-run flow, no API or data change.

## Goal

An owner who makes a team and puts off "Connect AI" should never be told something that is not true:

1. AI step "Do this later" (since #1225) records 회사 소개 as put off and opens 3/6 스킬. The bar shows 2/6 filled and the
   end screen says "나중에 하기로 했어요" for 회사 소개, though the owner never saw it. The step needs AI.
2. The end screen says "준비 끝났어요" with 4 of 5 rows put off.
3. At 1440×900 the no-AI notice under Home's box (after typing a first message) is below the fold.
4. With no AI, 팀 파일 says AI picks the files, and the invite message says "본인 AI 계정이 필요해요" while nothing is
   connected.

## Scope

In:

1. Keep the flow (#1225: AI later → 회사 소개 put off → next step that works without AI), and say why, once: a line on
   the step it lands on, "회사 소개는 AI가 있어야 해요. AI를 연결한 뒤에 할 수 있어요." The progress bar draws 회사 소개
   unfilled (grey) while it waits for AI, with a screen-reader word. The end screen's 회사 소개 row says "AI를 연결하면 할
   수 있어요" (no "지금 하기": the page's primary button is already "AI 연결하기"). Simpler than leaving it unrecorded:
   resume, the setup row and finishing all read `profile` as answered; changing that touches lib/welcome.ts and the server.
2. End screen title: "준비 끝났어요" only when every row is done and AI answers; else "거의 다 됐어요" with one line
   "나머지는 홈에서 언제든 할 수 있어요".
3. Composer: when the blocked notice appears (text typed while nothing can answer), scroll it into view
   (`block: 'nearest'`); Enter while blocked does it again.
4. 팀 파일 without AI: its description says you pick the files yourself now and AI uses them once connected (new key
   `welcome.teamFiles.descNoAi`). Invite message: the "본인 AI 계정이 필요해요" line only when the link says
   `connect_own` AND AI answers the person writing it (something is connected); with nothing connected, no line.

Out: server `memberAi` rules; the member-side welcome; the AI step's own copy.

## Steps

1. Plan (this file), first commit.
2. Welcome.tsx: aiLater note, Progress grey segment, DoneStep title + 회사 소개 row; i18n keys in 6 languages.
3. TeamFilesStep.tsx: descNoAi. lib/team-link.ts helper for the ownAi line; TeamLinkPanel + GoalCard use it.
4. Composer.tsx: scroll the blocked notice into view.
5. Unit tests (welcome, team-link, home-no-ai), e2e no-ai / welcome where touched. Walk 1440×900 and 390.
6. `changes/welcome-first-run-honest.md`.

## Decisions

None new. Follows #1225 ("launch walk copy") and docs/DECISIONS.md "W2 — AI connection first".

## Risks

Six languages (en is the source). Phone: the Progress bar is hidden labels there, the end screen is shared. Composer is
shared by every chat box: the scroll runs only when the blocked notice first shows (only Home passes `blocked`).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:prepush`, web unit tests for welcome / team link / home no-AI,
e2e `no-ai.spec.ts` and the welcome specs touched.

## Result

Built as planned. The 회사 소개 line says "AI를 연결한 뒤에 할 수 있어요": it does not come back by itself mid-walk, it
is reached again from the end screen's button after AI, the setup row, or ← 이전. Tests: welcome / team-link /
home-no-ai unit tests, e2e no-ai (new 1440×900 walk), welcome-skills, welcome-notes, phone-welcome-flow, welcome-tools.
