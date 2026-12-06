# Paste card: find the person's paste inside their own words

- Date (UTC): 2026-12-06 19:35
- Branch: `fix/paste-twin-mixed-text`
- Status: done
- Where: shared/src/connect/paste.ts, server/src/chat/connect-paste.ts. Why: the twin rule reads the person's messages
- Version impact: patch, a fix to the paste card's caution line and filled fields

## Goal

QA on qa.trina.app (2026-12-07): the paste card showed "This isn't exactly what you pasted" for a command the person
pasted exactly, whenever the same message held their own words ("npx -y … 붙여줘", a JSON block then a sentence), and
the key in that JSON was not filled in. The person's message was read as a whole, so "붙여줘" became an argument and the
JSON with words around it did not read.

## Scope

In: `pastedInText` finds the pasted parts of a message (the whole text, fenced blocks, top-level JSON objects, each
command line without the words before its command and a closing request), Korean and English. The twin rule uses it.
Out: what the AI passes as `pasted` is still read as it is (words in it stay arguments, and the caution shows).

## Steps

1. `pastedInText` in the shared parser; the twin rule in connect-paste.ts uses it.
2. Tests: tests/unit/paste-in-text.test.ts (Korean and English shapes, strictness) and mixed-message cases in
   tests/unit/connect-service-paste.test.ts.

## Decisions

None. The exact rule (samePasted) does not change: only the person's words are dropped, never a part of a command.

## Risks

Security: a looser twin would hide the caution or fill a key into a changed program. Only whole words of a closing
request (one not ASCII, or an English request word first) and the words before the command word are dropped; a
changed, added or dropped argument still differs, tested.

## Tests

`bun run typecheck`, `check:i18n`, `check:prepush`, the paste tests, tests/security/connect-paste-secrets.test.ts,
the web unit suite.
