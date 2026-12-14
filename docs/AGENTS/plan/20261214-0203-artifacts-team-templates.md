# Artifacts phase 2: "템플릿으로 저장" (an artifact becomes a team template)

- Date (UTC): 2026-12-14 02:03
- Branch: `feat/artifacts-team-templates`
- Status: done
- Where: server/src/artifacts, shared/src/api, web (viewer, Admin › Brand, chat template picker). Why: phase 2 of
  `docs/design/artifacts.md` (§3.3 "phase 2: 'team:<uuid>'", §11 Phase 2 first row) (see docs/REPOSITORY-RULES.md)
- Version impact: minor, a new feature (a table, new routes, new screens), nothing removed

## Goal

An artifact that looks good becomes a **team template**: its layouts are kept (only those layouts, in the order the
sample uses them), its content is the sample the AI replaces, and the owner and admins manage the team's templates in
Admin › Brand › Templates. The AI's `artifact_doc` catalogue and the chat template picker show them under "우리 팀".

## Scope

In:
- **Who saves.** Anyone with edit on an artifact (the folder rules' write, or an edit grant) may **propose** it: a
  member's save is a **draft** that only the owner and admins see. An owner's or admin's save is **published** at once.
  Owners and admins publish drafts in Admin › Brand › Templates. (The full option of the brief, not the fallback: the
  draft is one column, and the publish route is the admin's.)
- **Storage** (migration `377_c_team_templates.sql`; dev's highest C number is 375, 376 is left to the parallel comments
  PR): `team_templates` (id, kind, base template id, name, description, status draft|published, hidden, deleted_at,
  newest version, who made and published it, times) and `team_template_versions` (template, version, base template
  version, the allowed layouts as JSON, the sample content as JSON, who, when). Additive only.
- **The template id** is `team:<uuid>` (`ArtifactTemplate.id`, as §3.3 sketched). A team template is drawn by its base
  template (S1 … B2): `artifacts/team-templates.ts resolveTemplate(db, id, version?)` builds an `ArtifactTemplate` from
  the base with the layouts restricted to the version's list (documents: the block types the sample used), the base's
  order rules kept for those layouts, its name in every language and its description as the AI's `use` line. The
  renderers (engine, print, Word) are the base's.
- **Versioning.** Replacing a team template's sample from another artifact (an admin's "기존 템플릿 바꾸기" in the save
  dialog) adds a version. An artifact keeps `template.version` (the file and `artifact_docs.template_version`), so it is
  checked and drawn with the version it was made from. Name, description and hidden are labels on the template row,
  not versions. Delete is soft (`deleted_at`): the template leaves every list, and artifacts made from it still open,
  draw and change.
- **Sample content that does not leak.**
  - Only the content goes in: never the artifact's title, path, source chat, request words or history. Slide speaker
    notes (`notes`) are dropped (they are where a request is most often pasted).
  - A picture stays only when **every active team member** can read it (`team-files/embed.ts`: the reader check that
    `embedNarrowerFor` uses, over the team's members instead of a page's readers). Anything else becomes the
    placeholder `validate.ts HIDDEN_PICTURE`, as a shared artifact's pages mask a picture.
  - Refused: a confidential artifact (§6.3), a free-form page (no layouts to lock), a file changed outside the tool.
  - The save dialog says the sample is shown to the whole team.
- **The AI and the picker.**
  - `catalogueText` lists the published, not hidden team templates after the built-ins (the tool's listing: name, base,
    layouts; the `templates` action also shows each team template's sample, cut at 6,000 characters).
  - `create` with `team:<id>` uses the newest version of a published, not hidden one; validation is the base's slots on
    the restricted layouts. A draft, hidden or deleted template is "no template" for `create`.
  - The picker (`catalogue.ts templatePicker`) takes team ids; their cards carry `team: true` and the web shows them
    first under "우리 팀" (6 locales).
- **Routes** (contract `shared/src/api/artifact-templates.ts`, owner C):
  - `POST /api/artifact-docs/:id/template` (user): save as template; edit on the artifact needed (404 as for a missing
    one, 403 read_only/guest, 409 artifact_confidential/page/outside/no_template). Member → draft; owner/admin →
    published, or a new version of an existing one (`replace`). Limits: a member's open drafts ≤ 10, the team's
    templates ≤ 200, 20 saves a minute per person.
  - `GET /api/artifact-templates` (user): published, not hidden team templates. Members only see these; guests are not
    on the guest allow-list (403).
  - `GET /api/admin/artifact-templates`, `PATCH /api/admin/artifact-templates/:id` (name, description, hidden),
    `POST /api/admin/artifact-templates/:id/publish`, `DELETE /api/admin/artifact-templates/:id` (admin).
  - Audit: `artifact.template.save`, `.publish`, `.update`, `.delete`.
- **Web.** The viewer's "템플릿으로 저장" (a dialog: name, description, the note about the team, and for owners/admins
  "replace an existing one"); Admin › Brand gets two tabs, 브랜드 | 템플릿, the second a list with publish, rename,
  hide/show and delete; the picker's "우리 팀" group.

Out: a notice to admins when a member proposes (they see the drafts count on the tab); a preview picture of a team
template in the picker (the kind's icon); editing a template's sample in place (replace it from an artifact);
per-project templates.

## Steps

1. Migration 377, `artifacts/team-templates.ts` (resolve, save, list, publish, update, delete, the sample's scrub),
   `catalogue.ts` (team entries in the text and the picker), call sites (`tool.ts`, `http.ts`, `export.ts`,
   `thumb.ts`) resolve with the artifact's version.
2. Contract + routes, audit actions, API docs (`bun run docs:api`).
3. Web: the save dialog, Admin › Brand › Templates, the picker group; i18n in 6 locales.
4. Tests: unit (resolve, scrub, picture placeholder, versions), API (save, draft, publish, list, permissions,
   create-from-team-template validation), security matrix cases + route coverage, a web e2e.

## Decisions

`docs/decisions/20261214-artifacts-team-templates.md`. Extends 20261209-artifacts-content-model (the template id) and
20261209-artifacts-template-picker (a team group).

## Risks

- Permissions: the sample is widened to the whole team by design; the draft step and the admin's publish are the gate,
  the dialog says it, and pictures are masked unless the team reads them. Confidential artifacts are refused.
- Migration number: 377 on C's range; re-check origin/dev before the PR.
- The tool's listing text changes only when the team has templates, so the prompt pin tests are unchanged.
- Parallel PRs (comments, direct edit) touch the viewer: this PR adds one button and one dialog file there.

## Tests

`bun run typecheck`, `check:prepush`, `check:docs`, `check:i18n`; `tests/unit/artifacts-team-templates*.test.ts`;
`tests/security` (matrix cases for the six routes); the web e2e `artifacts-team-templates`.

## Result

Built as planned: migration 377, `server/src/artifacts/team-templates.ts`, the contract
`shared/src/api/artifact-templates.ts` (six routes), the viewer's save dialog, Admin › Brand › Templates (a second tab),
and the picker's "우리 팀" group in six languages. Differences from the plan:
- An owner or admin publishes at once only after their admin step-up (`canManage`); without it their save is a draft,
  so the user-level save route never skips the step-up the admin routes ask for.
- The `templates` action shows every sample while the team has at most 6 templates, else the one named by `template`.
- `team-files/embed.ts teamNarrowerFor` is a sibling of `embedNarrowerFor` (the same reader check, with every active
  non-guest member as the readers) rather than a call with a made-up page path.
PR: see the branch's pull request into `dev`.
