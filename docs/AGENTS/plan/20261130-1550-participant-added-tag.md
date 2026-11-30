# Participant picker: the "새로" tag reads "추가"

- Date (UTC): 2026-11-30 15:50
- Branch: `fix/participant-added-tag`
- Status: done
- Where: web/src/i18n/ko.ts. Why: a one-word Korean label (see docs/REPOSITORY-RULES.md)
- Version impact: patch — Korean wording of one existing label

## Goal

In the project participant picker, a person ticked but not yet saved shows the tag "새로". Read alone it looks like
"신입" (a new hire); the owner asked what it meant. It means "being added", so the Korean is "추가".

## Scope

- `projects.newTag` in `web/src/i18n/ko.ts` only. Other languages ("New", "Baru", …) stay.

## Steps

1. Change the string. 2. Run the i18n unit tests and typecheck.

## Decisions

- "추가" over "새로 추가": the tag sits next to a name in a narrow row; one word is enough.
