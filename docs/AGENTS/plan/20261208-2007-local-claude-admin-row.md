# Local Claude Code row on Admin › AI providers: plain states, its own hints

- Date (UTC): 2026-12-08 20:07
- Branch: `fix/local-claude-admin-row`
- Status: done
- Where: web (pages/admin/Engines.tsx, i18n), server (admin/engines.ts texts, chat/i18n.ts). Why: UI findings on the row
  that #1264 added (walk of 0.47.0).
- Version impact: patch — wording and one switch state on an existing row; no API or data change.

## Goal

The "Local Claude Code" row on Admin › AI providers tells an admin, in plain words, whether it can run and what is still
needed, and never shows text borrowed from the Claude Code row.

## Scope

In:
1. A server without the team's AI accounts: the badge says "Not available here" (not "Not installed"); the line under the
   name says why in plain words; the opened row drops the Claude Code row's developer text (`engines.localHelp`) and the
   "Local CLI sign-in on this server" mode line. The switch is disabled there while it is off (it can never run on this
   server); one that is on can still be switched off.
2. No usable Claude account: the line points to "Add account" under Claude Code (this row has no button of its own),
   in server texts `localClaudeNone` / `localClaudeNoneDetail`.
3. The opened row's hint follows the switch: off → "It stays off until you switch it on."; on but not ready → "It's on,
   but no one can use it until …" naming what is missing. The switch stays usable when a Claude account is only missing
   (an admin may switch it on first, then add the account).
4. One name in every language: the engine's name "Local Claude Code" (as the row, the picker and `allowances.devAgent`
   write it) replaces "로컬 Claude Code" and the translated forms. KO `devAgent.answered.allowed/denied` become 해요체
   like the other answered lines ("허용했어요", "거절했어요").

Out: the composer picker, the API engine row.

## Steps

1. Plan (this commit).
2. Server texts (admin/engines.ts, chat/i18n.ts); web i18n in six languages; Engines.tsx.
3. Unit tests: a-admin (texts), web unit for the row states.
4. Shots KO/EN, light/dark, 390 px against a QA copy.

## Decisions

None (follows docs/decisions/20261208-dev-mode-local-claude.md).

## Risks

Six languages (i18n-completeness, i18n-still-english). Phone page of the engine uses the same row.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/a-admin.test.ts, web/test/unit/local-claude.test.tsx,
i18n tests.

## Result

Done as planned. The badge of a server that can't run it is "Not available here" (KO "사용할 수 없음"); no Claude account
keeps the shared "Sign-in needed" badge, like the Claude Code row. Shots of the fixed row (KO/EN, light/dark, 390 px) were
taken against a private QA-Acme copy, in local-login and managed mode.
Review: on but unavailable says "can't run on this server, switch it off"; on at a limit says it runs again when the limit
ends; the unavailable badge and line name the server ("이 서버에서는 사용할 수 없음"; "which this server doesn't use").
