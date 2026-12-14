# Korean: the rooms surface is 대화, not 대화방

- Date (UTC): 2026-12-11 11:59
- Branch: `feat/ko-rooms-daehwa`
- Status: done
- Where: web/src/i18n/ko.ts, server Korean messages, shared step labels, Korean docs and README, tests. Why: the owner
  renamed the Korean rooms surface ("대화방 말고 대화라고 하자").
- Version impact: patch (Korean wording only; no keys, no English, no protocol)

## Goal

Every user-facing Korean "대화방" reads "대화" with the right particles (대화가, 대화를, 대화에, 대화로, 대화예요).

## Scope

In: ko.ts strings, server Korean messages (chat/i18n.ts, rooms/apps/text.ts, onboarding/form-skill.ts), shared
step labels and the room send label, docs/site/ko, README.ko.md, the Microsoft Store ko listing, the demo strings,
unit and e2e tests that match the Korean text.
Out: code comments, plans, the decisions archive and older decision files (history), CHANGELOG.md history, words the
AI matches in what people type (server/src/rooms/reader.ts keeps 대화방 as a name suffix), other languages.

## Steps

1. Replace 대화방 with 대화 and fix the particles, string by string.
2. Reword the few strings where "대화" then meant two things in one line.
3. List the places where 대화 (rooms) and 대화 (a Trina chat) meet in one view; propose fixes, do not pick.
4. Update tests; decision file; changes file.

## Decisions

docs/decisions/20261211-ko-rooms-called-daehwa.md.

## Risks

Wording only. A Trina chat label that already says 대화 may now sit next to a room label 대화 (listed in the PR).

## Tests

typecheck, check:prepush, i18n unit tests, the unit and e2e specs that match the Korean room text.

## Result

Built as planned: 38 ko.ts lines, 13 server/shared Korean strings, Korean docs and README. shared/src/step-labels.ts
is bundled in the Chrome extension, so the extension went to 0.16.22 (no protocol change). Trina-chat labels that
also say 대화 are listed in the PR for the owner. PR: https://github.com/trina-app/trina-ax/pull/1407
Follow-up in the same PR (the owner): every Korean label that means a Trina chat says 채팅 (about 95 ko.ts strings,
about 40 server/shared strings, the Chrome side panel's 새 채팅), so 대화 = rooms only; the decision file states it.
