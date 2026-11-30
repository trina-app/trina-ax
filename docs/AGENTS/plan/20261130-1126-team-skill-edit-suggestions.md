# Suggest an edit to a team skill, and skill versions (v1, v2, …)

- Date (UTC): 2026-11-30 11:26
- Branch: `feat/team-skill-edit-suggestions`
- Status: done
- Where: server/src/skills, shared/src/api/skills.ts, web Team skills page. Why: members can only suggest NEW skills
  today, and a skill's changes have no numbers or "what changed" line (see docs/REPOSITORY-RULES.md)
- Version impact: minor, a new feature (edit suggestions, skill versions) with a new migration and new endpoints

## Goal

The owner approved two team-skill features (2026-11-30, "ㄱㄱ"):

1. **Suggest an edit to an existing team skill.** On a team skill's row ("…" menu), anyone who can read it but not
   change it gets **Suggest edit**: they edit the text (SKILL.md and its text files) and write one line why. The people
   who review that skills folder see it in the existing Review tab with a before/after diff; **Apply** saves it as a new
   version (the suggester credited), **Decline** sends a short reason back (Inbox + live notice). People who can change
   the skill get **Edit** in the same place (the same editor, saved at once as a new version).
   "Suggest as skill" with a name a team skill already has offers to send it as an edit to that skill instead.
   A suggestion made on an older version says so in the review and shows the diff against the text as it is now.
2. **Light versions.** Every saved change to a skill (Files screen, AI, an applied suggestion, a restore) becomes v1,
   v2, … with one "what changed" line: drafted by the team's AI from the diff (the actor's own engine, one no-tools
   turn like the file picks), editable by people who can change the skill; without an AI the line is the changed files.
   **Versions** in the row's menu lists them (who, when, "from 민준's suggestion"), shows a version's diff, and
   **Restore** makes a new version with that content.

## Scope

In:
- migration 472_b: `skill_versions` (one row per version, its files as path + sha256 + size), `skill_version_blobs`
  (content by sha256, kept with the version) and `skill_suggestions.edit_of` / `base_version` for edit suggestions
  (their proposed files in `skill_suggestion_files`).
- server/src/skills/versions.ts: record a version from every file event in a skill root (team, group, project skills),
  one version per save (an AI turn's or an upload's several files are one); the first change of a skill made before
  versions existed records the text before it as v1. Restore, note edit, diff.
- server/src/skills/version-note.ts: the "what changed" turn (onboarding/file-rank.ts runFilesTurn with a new material
  kind), fallback "Changed: SKILL.md, examples.md".
- server/src/skills/edit-suggestions.ts: create, review data (diff against the current text, stale), apply (as the
  reviewer, one version with the suggestion), decline through the existing reject; turn a new-skill suggestion with a
  taken name into an edit suggestion.
- shared API + routes, Inbox line for an edit, web: Edit / Suggest edit / Versions in the skill row menu, the edit
  dialog, the versions dialog, the review dialog's edit view, Suggest-as-skill same-name offer.
- Trina AX MCP: `skills_list` entries carry `version` (the number of the skill's newest version).

Out:
- adding or deleting files in an edit (text files that are there only); pictures stay as they are.
- suggesting an edit from Claude/Codex through MCP (not cheap: a new write tool and its exact-list guards).
- personal skills (only the person uses them; Files keeps their history).

## Steps

1. Plan (this file).
2. Migration, shared contracts, server versions + note + edit suggestions + routes, MCP version field.
3. Web: menu items, dialogs, review view, i18n (en first; ko, id, ja, es, zh).
4. Unit tests (versions, edit suggestions, permissions, note fallback), security route cases, e2e at 1440 and 390.
5. Decision file, changes note, docs:api, prepush, independent review, one PR into dev, queue.

## Decisions

- docs/decisions/20261130-team-skill-edit-suggestions.md (edit suggestions and light versions).

## Risks

- Migration number: 471 is dev's highest for component B; no open PR takes 472.
- Permissions: edits are reviewed by the people who manage the skill's folder (managesSkillFolder), guests never
  suggest; a version list only for people who can read the skill; restore and note edits need write.
- The note turn costs the actor's AI usage: one small no-tools turn per version, never for applied suggestions
  (their line is the reason) or restores.
- Every save path must give one version: hooked on files/store.ts fileEvent like skills/changes.ts.

## Tests

`bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, `check:migrations`, unit tests for skills under
Bun 1.3.12, the security matrix for the new routes, web e2e for the Skills page at 1440 and 390.

## Result

Built as planned in PR #854. Differences: restore has no confirm (a new version, nothing lost: docs/decisions/20261123-
do-then-undo.md); the edit dialog hides each file's header (name, description, settings) and keeps it unchanged; the
suggester opens a waiting edit read-only in My suggestions; the extension's version moved to 0.9.2 because the shared
skills contract is in its bundle. Review fixes: per-file read checks in diffs and the editor, a file changed since read
is refused, write checks before an edit or restore, as-edit only into a folder the reviewer manages, a deleted skill's
versions put aside. Left out: suggesting an edit through MCP, adding or deleting files in an edit.
