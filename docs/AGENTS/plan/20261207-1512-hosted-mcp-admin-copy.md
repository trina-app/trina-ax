# Hosted teams: Trina AX MCP shows no server setup lines

- Date (UTC): 2026-12-07 15:12
- Branch: `fix/hosted-mcp-admin-copy`
- Status: done
- Where: web (Admin › Trina AX MCP, Settings › Trina AX MCP). Why: launch QA found developer text on a hosted team
- Version impact: patch, a wording fix on an existing page (no API or behaviour change)

## Goal

On a hosted team (`me.server.deployment === 'hosted'`) an owner or admin with the MCP connector off sees the
installer flag `--public-host HOST --app-connectors`, `server.json` and `MYCEL_REMOTE_MCP_ORIGIN` to copy. They
cannot change the server, and the people reading it are not developers. Hosted teams get one plain line instead;
self-hosted servers keep the setup lines.

## Scope

In:
- `ConnectorOff` (components/integrations/AiAppConnect.tsx): on a hosted team the admin view is one line
  "Not on for this team yet. Contact Trina support to turn it on." (no copy lines). Reuses the existing hosted check
  `me.server.deployment === 'hosted'` (as in DriveConnector, AccountDeletion, AppList).
- Admin › Trina AX MCP: the header line drops "It is turned on in the server setup." on a hosted team; the phone
  shows the same hosted line instead of "set up on a computer".
- Settings › Trina AX MCP on a phone, for an admin of a hosted team: the hosted line instead of "open on a computer".
- Strings in all five app languages plus Chinese (en, ko, ja, es, id, zh).

Out: the "Setup guide" link stays (a docs page). Turning the connector on for hosted teams is the hosting service's
job and is not changed here.

## Steps

1. Add `aiApps.offHosted` and `aiApps.adminDescHosted` to every language file.
2. Use them in ConnectorOff, admin/AiApps.tsx and pages/AiApps.tsx when hosted.
3. Unit test: Admin › Trina AX MCP with the connector off, hosted (no setup lines, the hosted line) and self-hosted
   (the setup lines stay).
4. changes/hosted-mcp-admin-copy.md.

## Decisions

none

## Risks

Text only, no migration. Phone and desktop both covered. All language files get the new keys (check:i18n).

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests for the page, a real walk at 1440 and 390 hosted and
self-hosted.

## Result

Built as planned. On a hosted team with the connector off, Admin › Trina AX MCP and Settings › Trina AX MCP (computer
and phone) show one line, "Not on for this team yet. To use it, contact Trina support."; the admin header drops "It is
turned on in the server setup." Self-hosted servers are unchanged. Unit test web/test/unit/admin-ai-apps-hosted.test.tsx.
Walked on the built web app with the mock server (hosted and self, 1440 and 390, ko and en).
