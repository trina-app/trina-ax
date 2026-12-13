# The welcome steps' Company step shows a company card: logo, name, site, summary and the photos saving puts in

- Date (UTC): 2026-12-13 03:12
- Branch: `fix/company-profile-card`
- Status: done
- Where: `web/` (the Company step), `server/src/onboarding/` and `server/src/routes/onboarding-welcome.ts` (what the
  step reads), `shared/src/api/` (the contract). Why: the step and its server side live there (see
  docs/REPOSITORY-RULES.md)
- Version impact: minor, a visible change to the Company step and two new owner-only read endpoints (additive)

## Goal

The owner, on setup step 2/6 "Company profile" for treesoop.com, saw only the address, one summary line, the intro-file
link, the buttons and a footnote that says the website's photos go into the brand folder. "저때 팀 로고도 나오는거
아냐? 왜 안보이지?"

Root cause: the server does find a logo. For treesoop.com the reading stages the 180 px apple-touch-icon as the team
logo's square icon (server/src/onboarding/site-icon.ts) and keeps the JSON-LD logo and the page's pictures
(brand-assets.ts). But the step shows none of it: docs/decisions/20261128-team-icon-from-site.md said "nothing new on
the screen while reading or in the saved state", so the staged icon only becomes the team logo after "Save and
continue", and only when the team has no logo yet. A team that already had one (or an owner who had pressed before)
never sees it at all. The photos the footnote mentions are never shown either.

## Scope

In:
- The saved state of the Company step becomes one lean card: the logo (the team's logo when it has one, else the
  website's icon that saving will make the team logo, else the website's logo picture, else a tile with the company's
  initial), the company name, the domain link, the one-line summary with Edit, and up to four small thumbnails of the
  photos saving puts into the brand folder (none: nothing shown).
- The footnote says it in plain words when saving also makes the found logo the team logo; otherwise as before.
- States: loading (a quiet tile placeholder), no website (initial tile, no link, no photos), the preview not loading
  (initial tile, no photos; the step still works).
- Server: `GET /api/onboarding/welcome/brand/preview` (owner) says what the card shows; `GET
  /api/onboarding/welcome/brand/picture?n=` (owner) serves the stored copy of one staged picture (PNG, JPEG or WebP by
  its bytes, size-capped, nosniff, `default-src 'none'; sandbox`, cross-site refused). No hotlinking, no new fetch.
- Mock server, all six locales (en.ts the source), a decision file, a changes note, tests.

Out: the review state before a first save (pasted text, the questions) keeps its form; no new fetches of the website
(the reading's own safe fetcher, `fetchBytes`, already collected everything); SVG stays as today (the rules never take
it; the AI help rasterises it in isolation); Admin › Team settings is unchanged.

## Steps

1. `shared/src/api/onboarding-welcome.ts`: `WelcomeBrandPreview` and the two endpoints.
2. `server/src/onboarding/brand-preview.ts`: what the card shows and the picture bytes; routes in
   `server/src/routes/onboarding-welcome.ts`.
3. `web/src/components/onboarding/CompanyCard.tsx`, used by `web/src/pages/Welcome.tsx` saved state; i18n in six
   locales.
4. Mock server handlers and a `/__test/brand-photos` hook.
5. Tests: `tests/unit/b-brand-preview.test.ts`, the web unit test, the e2e `team-icon-from-site.spec.ts` updated and a
   card e2e; screenshots at 1440 and 390, light and dark, for treesoop.com's data and for a site with no logo.

## Decisions

`docs/decisions/20261213-company-profile-card.md`, replacing the "nothing new on the screen" part of
`docs/decisions/20261128-team-icon-from-site.md`.

## Risks

Security: the picture route reads only files this draft staged (named by sequence number, never a path), or a placed
copy through the file layer's read check as the caller; bytes are re-checked (PNG/JPEG/WebP only, at most 6 MiB) and
served with nosniff and a sandbox CSP. Owner-only, like the brand action. No migration. Six languages.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/b-brand-preview.test.ts`, `tests/unit/b-site-icon.test.ts`,
the web unit tests of the step, `web/test/e2e/team-icon-from-site.spec.ts` and `welcome-notes.spec.ts`.

## Result

Built as planned. The card shows the team logo, else the staged square icon, else the website's logo picture, else the
initial; four photos at most; the footnote adds "and makes this logo the team logo" only when that is what saving does.
Differs from the plan: the screenshots come from `web/test/e2e/shots-company-card.spec.ts` against the mock, fed the
icon and photos the server's own picker and collector kept from treesoop.com (not committed), since the mock reads no
website. The Edit save reads the preview again after the brand action.
