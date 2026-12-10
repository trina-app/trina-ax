# Korean Home welcome card: no placeholder particle, no doubled 에서

- Date (UTC): see file name
- Branch: `fix/ko-welcome-particles`
- Status: in progress
- Where: web/src/i18n/ko.ts, shared/src/ko-particle.ts, tests/unit/ko-particle.test.ts. Why: QA sheet TC-9508.
- Version impact: patch, Korean wording and particle table only; no API or schema change

## Goal

The Korean welcome step "이 컴퓨터에서 업무 파일 가져오기" read "Trina AX가(가) … 내 파일 › 이 컴퓨터에서에서 나만 봐요":
the particle after the product name stayed written out (the product name is not in the particle table), and the place
label "내 파일 › 이 컴퓨터에서" already ends in 에서 and was followed by a second 에서 (also "…에서에 있어요").

## Scope

In: add the product name (Trina AX, Mycel) to the particle table, so every "{app}이(가)" / "{product}을(를)" in ko is
filled; name the place "내 파일 › 이 컴퓨터에서 가져온 파일" so any postposition after it reads right; rephrase
memberWelcome.filesHint. A unit test fills every ko text with the real product name and place label and fails on a
written-out particle or "에서에서".
Out: names typed by people (unknown Latin names keep the written-out form, by design).

## Steps

1. shared/src/ko-particle.ts: ax, trina, mycel.
2. ko.ts: files.findWork.myPlace, memberWelcome.filesHint.
3. tests/unit/ko-particle.test.ts: product particles and a sweep over ko.

## Risks

None known; the ko folder label "이 컴퓨터에서" (shared/src/folder-labels.ts) is a separate string and is unchanged.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:prepush`, tests/unit/ko-particle.test.ts and the web i18n tests.
