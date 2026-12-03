# Run account: two LOW follow-ups from the review of #951

- Date (UTC): 2026-12-02 21:15
- Branch: `fix/axrun-followups`
- Status: in progress
- Where: native/cmd/mycel-ctl (devenv-acl). Why: root's ACL passes of the dev environment's run account (docs/REPOSITORY-RULES.md)
- Version impact: patch, two small fixes in root's passes; nothing to see or do for anyone

## Goal

Close the two LOW findings of the last independent review of #951 (docs/decisions/20261202-devenv-run-account.md).

## Scope

In:
- `quarantineSkills` and `ensureSkills` move a `skills/` aside only when the run account owns it. A `skills/` of
  another uid (a restored or moved volume, a re-created server account) is refused, and left in place.
- `finish` returns the names lent at the top of a folder again after the folder is r-x, so names a still-live run made
  in between do not wait for the time-limited walk.

Out: the other LOWs of earlier rounds (setup mark format, devenv-clean report, lock timeout).

## Steps

1. Plan (this file).
2. The two fixes in `devenvacl_linux.go`.
3. A T1 probe for each in `tests/linux/srt-axrun.ts` (P17, P18); the decision file notes both.

## Decisions

None new; docs/decisions/20261202-devenv-run-account.md gets two lines.

## Risks

Root's passes on every area folder: a refused `skills/` gives its folder no write for a run (fail closed).

## Tests

T1 in Docker (`bun run tests/linux/srt-run.ts`), the Go tests, `bun run check:docs`.

## Result

(at the end)
