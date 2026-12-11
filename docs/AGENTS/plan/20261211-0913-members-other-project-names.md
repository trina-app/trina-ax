# Project members: no card from a project named like the person being added, or a 1-character name

- Date (UTC): 2026-12-11 09:13
- Branch: `fix/members-other-project-names`
- Status: done
- Where: server/src/chat/project-members.ts `namesOtherProject`. Why: the re-review of #1396 (A-, follow-up asked by
  the coordinator).
- Version impact: patch (one confirm card fewer in two cases; no setting, API or migration)

## Goal

The explicit-ask skip of `change_project_members` shows the card when the message names another project of the team
(#1396). Two over-asks: a project named "Bob" or "Bob Lee" forced a card on every "add Bob Lee", and a 1-character
project name ("A") matched ordinary words.

## Scope

In: `namesOtherProject` takes the names of the people and groups being changed (name, username, a group's labels) and
looks for a project name only outside those names (as it already did for the target's own name); a project name shorter
than 2 characters is not looked for. Out: the rest of the rule (#1396) unchanged.

## Steps

1. `namesOtherProject(words, target, others, subjects)`: blank out every own name (target, subjects) that holds the
   project's name before matching; skip names under 2 characters.
2. The call passes the changed subjects' names.
3. Tests in tests/unit/b-project-members-tool.test.ts (pure, and a real answer with a project named "Bob Lee").

## Decisions

none new.

## Risks

A project whose name sits inside the added person's name ("Lee" for Bob Lee) is no longer seen when only that person's
name holds it; named elsewhere in the message it still is.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:prepush`, `bun test tests/unit/b-project-members-tool.test.ts`.
