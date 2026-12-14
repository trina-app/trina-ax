# An artifact becomes a team template: members propose, owners and admins publish; layouts locked, the sample scrubbed

- Date: 2026-12-14
- Status: accepted
- Supersedes: none (extends [20261209-artifacts-content-model](20261209-artifacts-content-model.md): the template id
  `team:<uuid>`, and [20261209-artifacts-template-picker](20261209-artifacts-template-picker.md): a team group)
- Branch: feat/artifacts-team-templates (artifacts phase 2, first row; design `docs/design/artifacts.md` §3.3, §11)
- Plan: [20261214-0203-artifacts-team-templates](../AGENTS/plan/20261214-0203-artifacts-team-templates.md)

- **Ask:** "템플릿으로 저장": an artifact that looks good becomes a team template. Its layouts are locked, its content is
  the sample the AI replaces, and owners and admins manage the templates in Admin › Brand › Templates. The owner said
  "gas lanjut" and asked for the simplest safe option wherever something was left open.
- **Rule:**
  - **Who.** Anyone with edit on the artifact may save it: the owner of the file, someone the folder rules let write, or
    an edit grant. This is the same check as the viewer's request box (`artifacts/http.ts editorOf`). A member's save is
    a **draft**: only the owner and admins see it, and nobody's AI or picker offers it until one of them publishes it.
    An owner's or admin's save is **published** at once, but only after their admin step-up (`auth/mfa.ts canManage`).
    Without the step-up, their save is a draft like a member's. Guests never save, list or use one.
    Why not the fallback (only owners and admins save): the draft is one column and one admin route. It lets the people
    who make the good decks bring them in, and the team only gets a template after an admin has looked at it.
  - **What a template is.** It is a row in `team_templates` (migration 377: name, description, kind, base template,
    status, hidden, deleted_at, the newest version) plus immutable rows in `team_template_versions` (the base template's
    version, the allowed layouts and the sample). It is drawn by its built-in **base** template (S1 … B2): the base's
    slots, renderers, order rules and limits, with the layouts restricted to the ones the sample uses, in the order it
    first uses them. For documents, the block types are restricted the same way. `create` validates against exactly
    that, so a layout the template did not keep is "unknown layout". `team-templates.ts resolveTemplate`.
  - **The sample does not leak.**
    - Only the content is kept: never the artifact's title, path, source chat, request words or history. Slide speaker
      notes are dropped, because a request or a private remark is most often pasted there.
    - A picture stays only when every active member can read it (`team-files/embed.ts teamNarrowerFor`, the reader
      check of `embedNarrowerFor` with the whole team as the readers). Anything else becomes the placeholder
      `HIDDEN_PICTURE`, as a shared artifact's pages mask one. The dialog says the sample is shown to the whole team,
      and the admin row counts the placeholders.
    - Refused: a confidential artifact (§6.3), a free-form page (no layouts to lock), a file changed outside the app.
  - **No metadata in the sample (review of #1487).** A document's `meta` becomes the stand-ins
    `{ title: "Document title", date: "YYYY-MM-DD", author: "Author" }` (no `docNo`); its signers, revision authors
    and action owners become "Approver n", "Author" and "Owner". A slide's or tile's `meta`, `contact` and `source` text
    slots are dropped when optional, or a stand-in when required, and a dashboard's `filters` are dropped. A hidden
    picture loses its alt text too. This is done in `validate.ts maskPictures`, so a shared artifact's pages drop it as
    well; a kept picture keeps its alt text. The rest of the content is the example by design.
  - **Facts, dates and people columns too (second review of #1487).** A document's `facts` rows keep their labels and
    their values become "—" (D3's 일시 / 장소 / 참석자, D2's client and contact, D4's owner, for every document).
    Revision dates, action dues and timeline times become "YYYY-MM-DD". S3's cover `week` becomes "Week N". In every
    table (slides, dashboards, documents, budgets) a column whose header names people (담당, 담당자, 이름, 성명, 참석자,
    작성자, 책임자, owner, assignee, name, person) loses its cells. Narrative text and other cells stay, and the save
    dialog says so, naming names typed in body text or other table cells. Each scrub has a canary test that fails when
    the scrub is taken out (checked by reverting each one).
  - **Looked at again when shown.** The `templates` action and the admin's preview mask a sample's pictures again
    (`displaySample`). A picture whose folder narrowed after the save shows as the placeholder, with no path and no alt
    text. The members' list never carries a sample.
  - **The admin previews before Publish.** `GET /api/admin/artifact-templates/:id/preview` draws the newest sample
    with the base template, as the viewer draws pages, and links the source artifact (`source_doc_id`) only when that
    admin can open it themselves.
  - **Versions.** An owner or admin can save another artifact over a published template of the same base ("replace" in
    the dialog). That adds a version. An artifact keeps the template version it was made from (its file's
    `template.version`, `artifact_docs.template_version`), and is checked, drawn and exported with that version. Name,
    description and hidden are labels on the template, not versions: renaming shows the new name on old artifacts too.
  - **Hide and delete.** A hidden template, or a deleted one (soft: `deleted_at`), leaves the members' list, the AI's
    catalogue, the picker and `create`. Artifacts made from it still open, draw, download and change.
  - **The AI.** The tool's listing (the text each turn starts with) adds one short line per published team template
    after the built-ins (id, kind, quoted and cleaned name, base; at most 40, from one query), so it stays small at 200
    templates. The `templates` action gives their layouts with their slots, and each sample (all of them up to 6 templates, else the one asked for with `template`), cut at 6,000
    characters and marked as data, not instructions. With no team templates the text is byte for byte what it was, so
    the prompt pins hold.
  - **The picker.** `templatePicker` takes team ids that `create` may use. Their cards carry `team: true`, and the web
    shows them first under "우리 팀" (six languages), with the kind's icon (no preview file).
  - **Routes** (owner C): `POST /api/artifact-docs/:id/template` (user), `GET /api/artifact-templates` (user; guests
    are not on the guest allow-list), and `GET|PATCH|DELETE /api/admin/artifact-templates[/:id]` plus `POST …/publish`
    (admin), and `GET …/:id/preview` (admin). `replace` takes a published template only (409 draft). Guests' template
    picker looks up the built-ins only. Limits: 200 templates in a team, 10 open drafts per member (both counted inside the insert's transaction), 20 saves a minute per person. Audit:
    `artifact.template.save | publish | update | delete`, with the artifact's link id, never its title or path.
- **Left out:** a notice to admins when a member proposes (the drafts count shows on the tab); a preview picture of a
  team template; editing a sample in place (replace it from an artifact); per-project templates; making a template
  from a free-form page.
- **Tests:** `tests/unit/artifacts-team-templates.test.ts` (draft, publish, lists, permissions, the scrub, the picture
  rule, create validation, versions, hide, delete, the round trip); the security matrix
  (`tests/security/lib/artifact-templates-cases.ts`); `web/test/unit/ask-card-templates.test.tsx`; the web e2e
  `web/test/e2e/artifact-team-templates.spec.ts`.
- **Version impact:** minor (a new feature: a table, routes and screens; nothing removed).
