# One approver rule for the skill menu too (TC-9551)

- Date (UTC): 2026-12-01 09:00
- Branch: `fix/skill-approver-one-rule`
- Status: done
- Where: GET /api/skills, web skill row menu. Why: a team skill manager on a group's skill saw "수정 제안" (no "수정")
  while the editor, the save, the review queue and the AI already let them change it (docs/decisions/20261201-skill-edit-approvers.md:
  the team's skill managers approve group skills)
- Version impact: patch, a label fix

## Goal

The menu asks the server: GET /api/skills?shadowed=1 carries `mayChange` per shared skill from `mayChangeSkill`, the
function the editor, the save, the review queue and the AI already use. The menu shows Edit or Suggest edit by it.

## Scope

In: the flag, the menu, tests (a manager on a group skill; the menu label). Out: nothing else changes.

## Steps

1. Server flag, shared contract, web menu, mock. 2. Unit and web tests.

## Decisions

none (the decision file already says the team's skill managers approve group skills).

## Risks

The flag costs one rule check per shared skill on the Skills page only (not the "/" menu).

## Tests

b-skill-edit-approvers (manager on a group skill), demo-free-roam (menu label), check:prepush.

## Result

As planned.
