# A linked Chrome without host access can fetch file_upload files

- Date (UTC): 2026-12-09 08:24
- Branch: `fix/chrome-upload-cors`
- Status: done
- Where: server/src/http (CORS for the extension). Why: a server answer the extension needs (see docs/REPOSITORY-RULES.md)
- Version impact: patch (a bug fix on the server; no new endpoint, no extension change)

## Goal

On potenlab.trina.app the team AI tried three times to attach a 132 KB team PDF to a Daum Mail page in the owner's
linked Chrome and every try said the file "could not be fetched from the team server". The profile was linked the
app-led way (the desktop app's no-click connect), so the extension never asked Chrome for host access to the team's
address. Its `GET /api/chrome/uploads/:ticket` with `Authorization: Bearer <link token>` is then a cross-origin
request with a preflight, and the server's extension CORS (`chromeExtensionCors`) answers only the redeem path, the
side panel's paths and `/api/health`. The preflight got no `Access-Control-Allow-Origin`, so the fetch failed.

## Scope

In: answer CORS for `GET /api/chrome/uploads/<ticket>` (one path segment) from the extension's own ids only, with a
bearer token only, never with cookies; preflight and real response. Audit every other request the extension makes to
the team origin. Decision file, changes note, unit test.
Out: asking for host access in app-led linking (the server fix covers every profile without an extension update).

## Steps

1. `server/src/http/middleware.ts` `chromeExtensionCors`: an `upload` case (PANEL_ORIGINS, GET, the path built from
   `API.chromeUpload.path`, authorization header / bearer), preflight allows GET + authorization.
2. Audit: pairing.ts health + redeem, panel-worker.ts panel session, panel-trina.ts panel endpoints, tools.ts upload.
3. Test in `tests/unit/chrome-link.test.ts` (preflight, real GET with a ticket, unknown extension id, website origin).
4. `docs/decisions/20261209-chrome-upload-cors.md`, `changes/chrome-upload-cors.md`.

## Decisions

`docs/decisions/20261209-chrome-upload-cors.md`.

## Risks

Security: only the extension's own ids, only that one GET path, bearer only, no Allow-Credentials. The route keeps its
own checks (link token, the person's single-use ticket, 404 for every failure).

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-link.test.ts`, `tests/unit/chrome-panel.test.ts`,
`tests/e2e/chrome-extension.test.ts` (the real extension in Chromium, no host permission for the team).

## Result

Built as planned. `chromeExtensionCors` answers the upload ticket path for the extension's own ids with a bearer only.
The audit found no other gap (health, redeem, panel session and panel endpoints were answered; the WebSockets need no
CORS). A new e2e case attaches a team file through the real extension with no host permission; without the fix it
fails with the owner's exact error. PR: see the pull request of branch `fix/chrome-upload-cors`.
