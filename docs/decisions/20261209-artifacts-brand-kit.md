# One brand kit per team, set in Admin › Brand; one tokens function for every output

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-brand-kit (the owner started artifacts phase 1, 2026-12-09; design: `docs/design/artifacts.md`
  §5, §10.6, §11 PR 1, PR #1300)

- **Ask:** artifacts phase 1, PR 1: a brand kit (logo, colours, font, footer, theme) that every slide, document and
  dashboard is drawn with, set by owners and admins, first filled from the company profile and the team logo.
- **Rule:**
  - **One kit per team** in phase 1: one row of `brand_kits` (id `team`, migration `144_a_brand_kits.sql`, component A).
    A per-project kit (an agency's client colours) is phase 2. This is the design's proposal for open question **Q6**,
    taken as the default because the question is still open; the owner may change it.
  - **Fields:** name (≤ 60), logo (`team-icon`, `upload` or none), primary `#rrggbb`, secondary `#rrggbb` or none
    (derived from the primary), font from an allow-list (Pretendard default, Noto Serif KR for formal, Malgun Gothic as
    a system face that exports never embed), footer text (≤ 80, one line), page numbers on/off, a confidential mark
    (대외비) on/off, theme auto/paper/ink/brand (the intro deck's three themes; auto picks with the deck's rule).
    Every save bumps `version`; a save names the version it edits, and an older one is refused with 409 `stale`, so
    two admins never overwrite each other quietly. The audit records `brand.update` and `brand.logo`.
  - **Prefill:** until the first save, GET answers a kit filled from the company profile's first two colours (else
    Trina's neutral ink, `#2b2b2b`), the team logo when one is set, the company's (else the team's) name as the name
    and the footer, Pretendard, page numbers on, theme auto. Admin › Brand says so and the admin presses Save. Nothing
    is written by a read.
  - **The tokens live in `shared/src/brand-tokens.ts` (`brandTokens`)**, not only on the server: the Admin › Brand
    preview recomputes them as the admin edits, and the server answers the same values (GET `/api/brand`), so the
    preview cannot drift from the outputs. They give CSS custom properties (`--brand`, `--brand-2`, `--paper`, `--ink`,
    `--muted`, `--line`, `--panel`, `--accent`, `--cover`, `--on-cover`, `--on-brand`, `--font`) and the values a PPTX or
    DOCX writer needs (`office`: colours as `RRGGBB`, Latin and East Asian font names, embed or not, footer, page
    numbers, confidential, dark). The design's diagram says "one function, server": the server owns the kit and the
    writers call the function, which is shared code so the web can call it too.
  - **One colour maths** (review of #1307): the intro deck's and the promo video's colour functions
    (`server/src/promo-video/colors.ts`, `palette.ts`: contrast, mix, onColor, towardContrast, lightenToContrast, hsl,
    fromHsl, lightTo, usableBrand, …) moved unchanged into `shared/src/colour.ts`; the two server modules re-export them,
    and the brand tokens are built on them, so the deck, the video and the brand kit cannot drift. Moved byte for byte,
    so the deck's output is the same (#1305's golden test passes with the move). The tokens follow the deck's grounds:
    on ink the accent is the brand lightened with its hue kept (`lightTo`), on a light page it is darkened when it reads
    at 3:1 already and near-black type otherwise; "brand" needs `usableBrand` and white or near-black text at 4.5:1.
  - **Contrast:** every text colour reaches 4.5:1 on its ground. A colour that does not is moved toward contrast (toward
    black on a light page, toward white on ink), never used as it is; the brand colour itself stays as a mark (bars,
    the cover). Warnings tell the admin before saving and never block a save: the primary too light as text (with the
    colour text uses instead), a second colour under 3:1 on the page on any look (it is moved to 3:1, WCAG non-text
    contrast, and the warning names the colour used), a second colour too close to the first (RGB
    distance under 48: two yellows, not a dark blue and a dark green of the same lightness), a font exports do not embed,
    and "brand" chosen for a colour that cannot carry text (the paper look is used).
  - **Logo:** PNG, JPEG or WebP up to 1 MiB and 4096 px a side, at least 32 px on the long side and 16 px on the short
    (the team logo's checks, `shared/src/team-icon.ts`, with a low wordmark allowed), its metadata cut (EXIF with the
    place a photo was taken, XMP, comments: `uploads/metadata.ts cleanImage`). An SVG is code: the server draws it to a
    PNG with the converters' browser, scripts off (`onboarding/svg-raster.ts`, the design's "or is rasterised"), and
    keeps only the PNG, never SVG. A wide wordmark SVG is drawn large enough for a 32 px short side (up to 4096 px long).
    Refusals say what happened: an SVG over 512 KiB (413, before drawing), every print slot busy (409, try again), a
    server without that browser (503, upload a PNG), an SVG that cannot be drawn (400).
  - **An upload waits for Save** (review of #1307): it is kept as `<data>/brand-logo.pending`, which only Admin › Brand's
    preview reads. Saving the kit with logo `upload` moves it into place as `<data>/brand-logo` (one rename: members
    see the old or the new logo); saving without `upload` removes the uploaded logo; Cancel discards the pending one
    (`DELETE /api/admin/brand/logo`). The audit records `brand.logo` on that save. One pending file per team.
  - **Serving the logo:** signed-in members get the kit's own logo at `/api/brand/logo` with `default-src 'none';
    sandbox`, `nosniff`, and a refusal of requests another site starts (Fetch Metadata), like `/api/files/thumb`. Only
    owners and admins may name a `source` (team-icon, upload, pending: the preview's choices); a member who names one
    is refused (403), so an upload the kit does not use is never theirs to read.
  - **Who:** owners and admins read the admin view (warnings, upload state, profile colours) and write; every signed-in
    member reads the kit and its tokens and the logo (they will draw with it). Guests are not on the list yet (deny by
    default, `server/src/auth/guest-endpoints.ts`).
  - **Admin › Brand** sits in the Team group under Team settings: four grouped cards (logo and name, colours, font and
    theme, footer) with the shared settings row (14 px names, 13 px muted lines, the control on the right), a live
    preview of a cover slide, a numbers slide and a document's first page beside them on a computer (under them on a
    phone), and Save / Cancel at the bottom of the area. The preview is a picture at fixed pixel sizes, aria-hidden
    with a line that says what it shows.
- **Left out:** using the kit in any artifact (PR 2 onward), per-project kits (phase 2), shipping Noto Serif KR for
  exports (the export PR; the preview uses the system's serif until then), guests reading the kit.
- **Tests:** `tests/unit/a-brand-kit.test.ts` (tokens and contrast for many colours and themes, warnings, prefill,
  validation, permissions, stale version, audit, the logo: pending until Save, Cancel, removal on Save, sources for
  admins only, SVG refusals and wordmarks, EXIF; one colour maths for the deck and the kit), `tests/security/lib/brand-cases.ts`
  (the permission matrix), `web/test/unit/admin-brand.test.tsx`, `web/test/e2e/admin-brand.spec.ts`.
- **Version impact:** minor (a new admin page and new endpoints; nothing changes for existing data).
