# Only approvers change team skills; the diff's +/− in its own column

- Date (UTC): 2026-12-01 00:00
- Branch: `fix/skill-edit-approvers`
- Status: done
- Where: server/src/skills, chat/turn.ts, web skills dialogs. Why: the demo rehearsal of #854 found a group member who
  may write the group folder saving "수정 제안" at once as v2, and "+-" in the diff of a Markdown list line
- Version impact: patch, a fix to #854's rule and display

## Goal

Owner spec: members propose, only the owner, admins and the team's skill managers (팀 스킬 담당) approve. Today a group
member with write on groups/<x>/ saved directly (Edit mode, restore, AI save). And an added "- item" read "+-".

## Scope

In: one approver rule (`approvesSkill` / `mayChangeSkill`) for the edit dialog, saves, restores, line edits, who reviews
and is told of an edit suggestion; the AI's write/edit of an existing team or group skill by a non-approver becomes their
suggested edit (nothing saved); Files saves stay and are versions; the diff marker in its own column. Tests for a
writer-member.
Out: project skills (their writers still change them), new-skill saves in a group's folder.

## Steps

1. Rule in versions.ts; suggestions.ts reviews/notices; turn.ts askSkillWrite → proposeFromChat.
2. SkillDiff gutter; mock; e2e; unit tests.

## Decisions

docs/decisions/20261201-skill-edit-approvers.md

## Risks

A skill manager of skills/ only (not in the group) approves group skills but needs write to apply (mayChangeSkill also
checks write).

## Tests

typecheck, check:prepush, b-skill-edit-approvers, b-skill-edit-versions, skill areas under 1.3.12, e2e skill-edit-versions.

## Result

As planned.
