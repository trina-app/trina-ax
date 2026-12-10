# A linked Chrome fetches file_upload files without host access to the team

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: fix/chrome-upload-cors (the owner's live case on the team server, 2026-12-09)

- **Ask:** the team AI tried three times to attach a 132 KB team PDF to a Daum Mail compose page in the owner's linked
  Chrome profile. Every try ended "could not be fetched from the team server; nothing was attached".
- **Why it failed:** the profile was linked through the desktop app
  ([20261128-chrome-app-led-linking.md](20261128-chrome-app-led-linking.md)). That way never asks Chrome for the
  optional host permission for the team's address (only the popup's Connect does). Without it the extension's
  `GET /api/chrome/uploads/:ticket` with `Authorization: Bearer <link token>` is a cross-origin request with a
  preflight, and the server's extension CORS answered only the redeem, the side panel's paths and `/api/health`.
- **Rule:** every request the extension makes to the team's address must work without host access, because an app-led
  link has none. `chromeExtensionCors` (`server/src/http/middleware.ts`) answers `GET /api/chrome/uploads/<ticket>`
  (one path segment, built from `API.chromeUpload`) cross-origin: only the extension's own ids (the same set as the
  side panel), only with a bearer token (the preflight must ask for `authorization` and GET), never with cookies (no
  Allow-Credentials). The route keeps its own rules: the link token, the person's own single-use ticket, the same 404
  for every failure. The fix is on the server, so every installed extension works again without an update.
- **Audit (2026-12-09):** the extension's other requests to the team: `/api/health` (popup probe) and
  `POST /api/chrome/redeem` (pairing.ts), `POST /api/chrome/panel-session` (panel-worker.ts) and the panel's endpoints
  (panel-trina.ts, `auth/panel-endpoints.ts`) were answered already; the two WebSockets are not subject to CORS. The
  upload ticket was the one gap.
- **Tests:** `tests/unit/chrome-link.test.ts` ("file_upload's ticket fetch …"), `tests/e2e/chrome-extension.test.ts`
  ("file_upload into a profile with no host access …", the real extension in Chromium; it failed with the owner's error
  before the fix).
- **Version impact:** patch (a server bug fix; no new endpoint, no extension change).
