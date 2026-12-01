# Moving or renaming a team or group skill follows the approver rule; a stale project-skills e2e

- Date (UTC): 2026-12-01 11:00
- Branch: `fix/skill-move-approvers`
- Status: done
- Where: server/src/skills/move.ts, skills/folder-actions.ts, web skill row menu, tests. Why: the known gap in
  docs/decisions/20261201-skill-edit-approvers.md (a group member who writes the folder could move or rename its skill)
- Version impact: patch, a permission fix within the approver rule

## Goal

Non-approvers cannot move (Move menu, move_skill) or rename / take files out of (skill_files) a team or group skill:
the same `mayChangeSkill` as edits. Copies stay open. And `project-skills.spec.ts` "sharing a personal project…": stale
since docs/decisions/20261123-do-then-undo.md replaced its confirm dialog with an info toast; the test now checks the toast.

## Scope

In: planMove block `moveNotApprover`, skill_files refusal, Move hidden by `mayChange`, tests updated for the rule,
the e2e fixed. Out: a group's whole folder rename (admins, folder rules).

## Steps

1. Server rule in planMove and planFolderAction. 2. Web Move visibility. 3. Tests. 4. Decision update.

## Decisions

docs/decisions/20261201-skill-edit-approvers.md updated (the gap closed).

## Risks

Existing tests had group members move or rename group skills; they now act as approvers (a skill manager or an admin).

## Tests

b-skill-edit-approvers, move-skill, skill-files, skill areas, web unit, e2e project-skills / skill-edit-versions,
check:prepush.

## Result

As planned. The e2e failure was a stale test, not a bug.
