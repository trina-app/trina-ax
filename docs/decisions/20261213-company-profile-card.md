# The Company step shows a company card: the logo, the name, the site, the summary and the photos saving puts in

- Date: 2026-12-13
- Status: accepted
- Supersedes: the "Nothing new on the screen while reading or in the saved state" part of [The team logo comes from the company website's square icon](20261128-team-icon-from-site.md)
- Branch: fix/company-profile-card (the owner, 2026-12-13)

- **Ask:** on setup step 2/6 "Company profile" for a company website: "여기서 좀 더 프로필을 잘 보여주면 좋을 듯? 저때 팀
  로고도 나오는거 아냐? 왜 안보이지?"
- **Why it did not show:** the reading did find the logo (for the owner's site, its 180 px apple-touch-icon, staged as
  the team logo's square icon, plus the JSON-LD logo and the page's pictures). But the step showed none of it by rule, and
  the icon became the team logo only after "Save and continue", only while the team had none.
- **Rule:** the saved state is one card: a 48 px logo tile, the company's name, the website as a link, the summary line
  with Edit, and up to four small photos that saving puts into the brand folder (none: nothing). The logo is the team
  logo when the team has one; else the website's square icon staged for it (saving makes it the team logo); else the
  website's logo picture; else the company's initial. The footnote under "Save and continue" says, when it is true,
  "…and makes the website's logo the team logo" (not "this logo": with the team's AI another icon of the website may be
  the one set). Once the preview has come and the reading kept no photos, it promises only the intro file. A photo with
  the logo's own bytes is left out. Saving still never replaces a logo someone set.
- **Rule, the server:** `GET /api/onboarding/welcome/brand/preview` and `GET /api/onboarding/welcome/brand/picture?n=`
  (owner, like the brand action) read only what the owner's latest website reading kept; nothing is fetched. A picture is
  named by `icon` or its row number, never a path; its bytes come from the staging folder or, once placed, from the team
  file through the file layer's read check as the caller; they are checked again (PNG, JPEG or WebP by the bytes, at most
  6 MiB) and served with nosniff, `default-src 'none'; sandbox`, `private, no-cache`, and a cross-site request is refused.
  Never SVG (the reading keeps none), never the website's address.
- **States:** loading: a quiet tile; no website: the initial, no link, no photos; the preview failing: the initial, no
  photos, the step works as before. The first answer is asked once more after 3 s when it has fewer than four photos (the
  reading keeps pictures for a moment after its answer).
- **Left out:** the review before a first save (pasted text, the questions) keeps its form; Admin › Team settings is
  unchanged.
- **Tests:** tests/unit/b-brand-preview.test.ts, web/test/unit/welcome.test.tsx (the card's states),
  web/test/e2e/team-icon-from-site.spec.ts, tests/security/lib/misc-cases.ts (both routes by role).
- **Version impact:** minor (a visible change to the step and two additive owner-only endpoints).
