# Brand kit: one per team, Admin › Brand, a tokens function

- Date (UTC): 2026-12-09 09:40
- Branch: `feat/artifacts-brand-kit`
- Status: done
- Where: server/ (table, routes, tokens), shared/ (API contract, the tokens function), web/ (Admin › Brand). Why: core
  team settings that every artifact will use (docs/REPOSITORY-RULES.md, team settings live in the core)
- Version impact: minor. A new admin page and new API endpoints, nothing removed or changed (docs/RELEASE-CI.md
  "Version numbers")

## Goal

Phase 1, PR 1 of the artifacts design (`docs/design/artifacts.md` on `docs/artifacts-design`, PR #1300: §5 Brand kit,
§10.6 Admin › Brand, §11 Phase 1 row 1, §12 Q6). Every slide, document and dashboard the next PRs make needs the team's
logo, colours, font and footer from one place. Owners and admins set them once in Admin › Brand; the first time the
page opens it is filled from the company profile and the team logo, and the admin presses Save.

## Scope

In:

1. Migration `144_a_brand_kits.sql` (Admin is component A, 100–199; dev's highest A is 143): `brand_kits` with the doc's columns (`id`, `name`,
   `logo`, `primary`, `secondary`, `font`, `footer`, `footer_flags`, `theme`, `version`, `updated_by`,
   `updated_at`). One row per team in phase 1 (Q6 proposal: per project is phase 2).
2. Logo: PNG, JPEG or WebP up to 1 MiB (the team logo's checks), or an SVG that is drawn to a PNG on the server
   (`onboarding/svg-raster.ts`, the doc's "or is rasterised"); stored as one file `<data>/brand-logo` like the team
   logo, never inside the team folder. The kit's `logo` is `team-icon` (use the team logo), `upload` or none.
3. API (`shared/src/api/brand.ts`, `server/src/routes/brand.ts`):
   - `GET /api/admin/brand`, `PUT /api/admin/brand` (owner/admin): the kit, whether it is a prefill not saved yet,
     contrast warnings, the tokens. PUT validates `#rrggbb`, the font allow-list, the theme, footer ≤ 80 chars, and
     takes the version it edits (409 on a stale one). Audited `brand.update`.
   - `PUT /api/admin/brand/logo` (binary), `DELETE /api/admin/brand/logo` (owner/admin), audited.
   - `GET /api/brand` (every signed-in member): the saved kit and its tokens, what a renderer needs; `GET /api/brand/logo`
     (members): the logo's bytes.
4. Tokens (`shared/src/brand-tokens.ts`, so the server's writers and the web preview use one function): CSS custom
   properties (`--brand`, `--brand-2`, `--ink`, `--paper`, `--line`, `--font`, …) and the values a PPTX/DOCX writer
   needs (hex without `#`, font family names, footer, theme). Colours that miss 4.5:1 are moved toward contrast, never
   used as they are (the deck's rule, with the same contrast maths).
5. Prefill: no saved row → the company profile's first colour (else Trina's neutral ink), the second colour as
   secondary, the team logo when set, Pretendard, footer = team name, page numbers on, theme auto.
6. Admin › Brand page under the Team group, in the polish PR's rhythm (grouped setting cards, control on the right,
   14px rows, 13px muted lines), with a live preview of a sample cover slide, a KPI slide and a document's first page
   drawn from the tokens. Six locales.
7. Security matrix, route coverage and `bun run docs:api`; the web mock server answers the new routes.

Out: using the kit in any artifact (PR 2+), per-project kits (phase 2), embedding Noto Serif KR in exports (PR 9:
the font is only a choice here; the preview uses the system's serif when the face is not installed).

## Steps

1. Plan (this commit).
2. Migration, shared contract and tokens, server module and routes, audit, realtime notice.
3. Security cases, route coverage, API docs.
4. Web: page, menu item, phone list, i18n, mock server.
5. Unit tests (validation, permissions, tokens), web unit test, web e2e, screenshots dark and light at 1440.
6. Decision file, `changes/artifacts-brand-kit.md`, PR.

## Decisions

`docs/decisions/20261209-artifacts-brand-kit.md`: one kit per team, where the tokens live, logo storage and SVG,
the open questions answered with the design doc's proposals (Q6).

## Risks

- Migration number: 144 (A range) is free on dev at the time of writing; check again before the PR.
- An SVG logo is code: it is never stored or served as SVG, only the PNG the browser drew with scripts off.
- Members can read the kit (they render with it) but only owners/admins write it.
- Six locales; phone width (the page is one column there, the preview under the settings).

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`, unit tests for the
validation, permissions and tokens, web unit tests, a web e2e for Admin › Brand, `tests/security` for the new routes.

## Result

Built as planned, with these differences:

- Migration `144_a_brand_kits.sql`, not 709: Admin is component A (100–199); 143 was the highest A number on dev.
- The tokens live in `shared/src/brand-tokens.ts` (the design says "one function, server"): the server owns the kit and
  answers the tokens, and the same function runs in the Admin › Brand preview, so the two cannot drift. Its colour maths
  repeats `server/src/promo-video/colors.ts`, because shared code cannot import the server's.
- Contrast warnings never block a save: a colour that misses 4.5:1 is moved for text, and the warning names the colour
  used. "Two colours too close" is an RGB distance under 48, not a contrast ratio: a dark blue and a dark green of the
  same lightness are two colours.
- Endpoints: `GET/PUT /api/admin/brand`, `PUT/DELETE /api/admin/brand/logo` (owner/admin), `GET /api/brand` and
  `GET /api/brand/logo` (members). Guests are not on the guest list yet (deny by default).
- On a phone the logo upload opens the device sheet (components/DevicePick.tsx), like the team logo's.
- The preview is a picture at fixed pixel sizes (`components/brand/BrandPreview.tsx`, added to the type-scale test's
  PICTURES), aria-hidden with one line that says what it shows.
- Review of #1307 (head c87558ad8): an upload is pending until Save (`<data>/brand-logo.pending`), Cancel discards it,
  a save without `upload` removes the logo; only owners and admins may name a logo `source`; the second colour reaches
  3:1 on every look with a warning; the deck's colour functions moved unchanged into `shared/src/colour.ts` and the
  server re-exports them (no parity test needed: one copy; #1305's golden test passes with the move); "brand" needs
  `usableBrand`; SVG refusals name the cause (over 512 KiB, busy, no browser, not drawable) and a wide wordmark is drawn
  with a 32 px short side; a raster logo may be 16 px on its short side; JPEG EXIF is cut (`cleanImage`); the name
  refuses control characters.
- Screenshots (1440 × 900, light and dark, before and after a save) come from `web/test/e2e/admin-brand.spec.ts` with
  `BRAND_SHOTS=<dir>`.
