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
    writers call the function, which is shared code so the web can call it too. The colour maths repeats
    `server/src/promo-video/colors.ts` (shared code cannot import the server's); the next PR that moves the deck onto the
    template engine may make the deck use these.
  - **Contrast:** every text colour reaches 4.5:1 on its ground. A colour that does not is moved toward contrast (toward
    black on a light page, toward white on ink), never used as it is; the brand colour itself stays as a mark (bars,
    the cover). Warnings tell the admin before saving and never block a save: the primary too light as text (with the
    colour text uses instead), a second colour too faint on ink pages, a second colour too close to the first (RGB
    distance under 48: two yellows, not a dark blue and a dark green of the same lightness), a font exports do not embed,
    and "brand" chosen for a colour that cannot carry text (the paper look is used).
  - **Logo:** PNG, JPEG or WebP up to 1 MiB, 32–4096 px a side (the team logo's checks, `shared/src/team-icon.ts`), stored
    as one file `<data>/brand-logo` outside the team folder. An SVG is code: the server draws it to a PNG with the
    converters' browser, scripts off (`onboarding/svg-raster.ts`, the design's "or is rasterised"), and keeps only the
    PNG; a server without that browser answers 503 and asks for a PNG. Never stored or served as SVG. The logo is served
    to signed-in members at `/api/brand/logo` with `default-src 'none'; sandbox`, `nosniff`, and a refusal of requests
    another site starts (Fetch Metadata), like `/api/files/thumb`.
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
  validation, permissions, stale version, audit, logo upload incl. SVG and its headers), `tests/security/lib/brand-cases.ts`
  (the permission matrix), `web/test/unit/admin-brand.test.tsx`, `web/test/e2e/admin-brand.spec.ts`.
- **Version impact:** minor (a new admin page and new endpoints; nothing changes for existing data).
