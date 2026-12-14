# A brand kit per project (artifacts phase 2, Q6)

- Date (UTC): 2026-12-14 13:45
- Branch: `feat/artifacts-project-brand`
- Status: done
- Where: server/src/artifacts (C), shared/src/api (contract), web/src/pages (project page). Why: the per-project brand
  is artifacts phase 2 (docs/design/artifacts.md §5, Q6), owner C (docs/WORKPLAN.md: artifacts)
- Version impact: minor, a new feature (a project's own brand, new routes and a migration), nothing removed

## Goal

An agency makes artifacts for several clients. Today every artifact is drawn with the one team brand kit (Admin ›
Brand). A project can now have its own kit (a client's colours, font, footer, logo): an artifact saved in that project's
folder is drawn and exported with it; a project without one uses the team's.

## Scope

In:
- Migration 379 (`project_brand_kits`, one optional row per project, removed with the project).
- Brand resolution by the artifact's current path (the project whose folder holds it, else the team), at draw time:
  the viewer's pages (slides, documents, dashboards), the free-form page's base, the PowerPoint, PDF and Word exports
  and the slide thumbnails. Their cache keys carry the resolved kit and its version, so a changed or moved-to brand is
  drawn again.
- **Found while planning:** on dev the team kit itself reaches only free-form pages; slides, documents, dashboards,
  exports and thumbnails draw with the templates' own colours ("none until the team's brand kit is wired in",
  export.ts). This PR wires the resolved kit (project or team) into all of them, colours, font, footer and theme.
- Routes `/api/projects/:id/brand` (GET, PUT), `/api/projects/:id/brand/logo` (GET, PUT, DELETE): members read
  (anyone else 404, as for a missing project), whoever may edit the project (its creator, the owner and admins past
  their step-up, while they write its folder) saves. The logo has the team logo's checks and limits.
- Web: the project page's side column shows the brand (team or own); `/projects/:id/brand` is the editor: "Use the
  team brand" or "Own brand" with Admin › Brand's form and live preview (one shared component). Members read it.
- The template picker shows the chat's resolved brand colours on its cards.

Out: the logo drawn inside slides and documents (the team kit does not draw it either yet: the engine reads a logo
from a team path, the kits keep it outside the team folder); one-off brands per artifact.

## Steps

1. Migration 379, `server/src/artifacts/project-brand.ts` (read, save, logo files, resolve by path), reusing
   admin/brand.ts helpers made generic.
2. Wire the resolved tokens into http.ts pages, export.ts (key + build), thumb.ts (key + layout), page brand,
   team template preview and the picker card.
3. Contract `shared/src/api/project-brand.ts`, routes in routes/artifact-docs.ts, audit `project.brand`.
4. Web: shared BrandForm with save/upload hooks, ProjectBrand page, side row, i18n (six languages).
5. Tests: unit (resolution, move, export key, permissions, 404 for outsiders), security matrix and route coverage,
   docs:api, screenshots.

## Decisions

docs/decisions/20261214-artifacts-project-brand.md (a separate table, resolution by current folder, who edits).

## Risks

Migration number (379 on dev now). Permissions: a project's kit must not reach anyone outside the project. Export and
thumbnail caches must change with the brand. Five app languages; phone width for the editor.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, the artifacts and brand
unit tests, tests/security for the new routes.

## Result

Built as planned. Differences: the project's brand is its own page (\`/projects/:id/brand\`, a row in the project's side
column) rather than a section of the edit dialog, so Admin › Brand's form and live preview fit (the form moved to
\`web/src/components/brand/BrandForm.tsx\` and is shared). The picker cannot redraw its static preview pictures, so it
shows the brand as a line with its two colours and a band on each card. Admin › Brand › Templates' preview uses the
team kit. Screenshots: project Brand (team, own) and an artifact before and after, at 1280 px and phone width.

Review follow-up (security review of #1502, no blockers): the kit's font now reaches the viewer's slide pages
(`pageHtml` font) and the slide thumbnails (`renderSlidePngs` → `buildTypst` font), with tests on the page HTML and the
thumbnail's typst source. A serif kit is measured with a width factor (`engine/text.ts measuredIn`, 1.13 for Noto
Serif KR) and one more size step; S1 and S3 tests with Hangul as long as Pretendard fits keep every line in its box (and
fail without the factor). The security matrix's project logo row now saves a kit with an uploaded logo and checks 200
and an image for members, 404 for everyone else. A project deleted for good removes its logo folder at once. No
`brand.changed` is sent for a project's kit. `bun.lock` is dev's.
