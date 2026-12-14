# A project may have its own brand kit; an artifact is drawn with the kit of the project its file is in now

- Date: 2026-12-14
- Status: accepted
- Supersedes: none (extends [20261209-artifacts-brand-kit](20261209-artifacts-brand-kit.md): one kit per team in
  phase 1, the design's Q6)
- Branch: feat/artifacts-project-brand (artifacts phase 2, "Per-project brand kit"; design `docs/design/artifacts.md`
  §5, Q6)
- Plan: [20261214-1345-artifacts-project-brand.md](../AGENTS/plan/20261214-1345-artifacts-project-brand.md)

- **Ask:** an agency makes artifacts for several clients. A project should be able to use a client's colours, font,
  footer and logo, and its artifacts and downloads should look like that client's, while other projects keep the team
  brand.
- **Rule:**
  - **Where it is kept.** One optional row per project in `project_brand_kits` (migration 379), with the same fields and
    meanings as the team's `brand_kits` row. It goes with its project (`ON DELETE CASCADE`). No row: the project uses
    the team kit. Its uploaded logo is `<data>/project-brand/<project id>/logo` (pending upload: `logo.pending`),
    outside the team folder, with the team logo's checks and limits (PNG, JPEG, WebP up to 1 MiB, an SVG drawn to a
    PNG, metadata cut). A project deleted for good takes its logo folder with it
    (`chat/project-delete.ts`, `routes/chats.ts`); any left over is removed when the server starts.
  - **Which kit an artifact uses.** The kit is chosen when the artifact is drawn, never written into its content
    (design §4, §5). The project whose folder holds the artifact's file **now** (the deepest one, not one whose folder
    is in the trash): its own kit, else the team's saved kit, else none (each template's own colours; nothing is
    guessed from the company profile). A moved artifact follows its new folder. The viewer's pages, a free-form page's
    base colours and font, the PowerPoint, PDF and Word downloads and the slide thumbnails all use it. The download and
    thumbnail caches include the kit and its version, so a changed kit or a move draws them again.
  - **The kit's face everywhere, and room for it.** The face (Noto Serif KR, Malgun Gothic) is set on every output:
    the viewer's slide pages (`engine/html.ts pageHtml`) and the slide thumbnails (`engine/raster.ts renderSlidePngs`
    → typst) as well as the PowerPoint and PDF. Lines are measured with Pretendard's widths and 10 % room; Noto Serif
    KR's Hangul is 966/1000 em against Pretendard's 864 (12 % wider), so a deck or dashboard drawn in it is measured
    with Pretendard's widths times 1.13 (`engine/text.ts measuredIn`, `FONT_WIDTH`) and the fitter gets one more step
    (the role's smallest size over that factor). A text that fits in Pretendard (what the save checks) stays inside
    its box in the serif face. Malgun Gothic is only drawn where it is installed and is not measured (factor 1).
  - **No live event.** Saving a project's kit sends nothing to connected people (the team kit's `brand.changed` went to
    everyone, and the web has no handler for it); a page or download opened after the save uses the new kit.
  - **The team kit reaches every output now.** Before this change only free-form pages used the team kit. Slides,
    documents and dashboards were drawn with the templates' own colours ("none until the team's brand kit is wired
    in"). Every output now uses the chosen kit's colours, font, footer and theme. The logo is not drawn inside
    artifacts yet, for the team kit or a project's: the engine reads pictures from team paths, and both kits keep their
    logo outside the team folder.
  - **Who.** The project's members (they read its folder) read its kit on its brand page. Whoever may edit the project
    changes it: they write its folder and either made it or are the owner or an admin past their step-up
    (`canManage`). Never a guest. A member who may not: 403. Anyone outside the project, the owner and admins outside it
    included, gets the 404 of a missing project, so a client's name, colours and logo never reach them. Saves check the
    version (409 stale) and are audited as `project.brand`.
  - **A shared artifact.** Someone who opens an artifact through a share sees it drawn with its project's kit: the
    kit is part of how the artifact looks, like its content, which they can already read. They cannot open the
    project's brand page.
  - **The picker.** The template picker's card (AskUserRequest.templateBrand) names the kit the artifact will be drawn
    with: the chat's project's, else the team's, as a line with its two colours and a band on each preview. The
    chat's project is a guess: an artifact saved elsewhere (another folder named by the AI) is drawn with that place's
    kit, so the line can differ from the drawn artifact in that case. Left as is: the line is a hint, never applied. Admin ›
    Brand › Templates draws a team template's preview with the team kit.
- **Why:** choosing the kit when the artifact is drawn keeps one artifact one file. It also means a changed kit, or a
  move into another project, changes how the artifact looks with no rewrite, as the design says. A separate table
  rather than more rows in `brand_kits` lets a project's kit go with its project, and an older build never sees it.
- **Left out:** the logo inside slides and documents; a brand per artifact; a project's own templates.
- **Tests:** `tests/unit/c-project-brand.test.ts` (resolution, move, outsider 404, read-only member, logo checks,
  export rebuilt for a changed kit, picker), `tests/security/lib/brand-cases.ts` (the matrix), web unit tests.
- **Version impact:** minor (a new feature: routes, a migration, a page).
