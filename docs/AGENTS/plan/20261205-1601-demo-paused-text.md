# Free-roam demo: the paused text says when and where to go

- Date (UTC): 2026-12-05 16:01
- Branch: `fix/demo-paused-text`
- Status: in progress
- Where: `server/src/demo/free-roam.ts` (REST_TEXT), `web/src/i18n/*.ts` (`demo.free.rest`), their tests.
- Version impact: patch. Wording only; no API or data change.

## Goal

A visitor who asks while the live demo is paused read "resting, try again later": no time, no way forward. The text
now says "paused for a moment, try again in a few minutes" and points to the demo video and the code on GitHub.

## Scope

In: REST_TEXT and the web's `demo.free.rest` in all six languages (plain URLs: the message is plain text).
Out: "AI is resting until {time}" texts (`restUntil`, `resting`) and BUSY_TEXT; they do not share the constant.

## Steps

1. Change the six strings (server + web), 2. update the two tests that assert the English text, 3. changes/ note.
