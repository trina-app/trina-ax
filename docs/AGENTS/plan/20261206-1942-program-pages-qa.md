# Program pages: fixes from QA on qa.trina.app (after #1176)

- Date (UTC): 2026-12-06 19:42
- Branch: `fix/program-pages-qa`
- Status: done
- Where: web (Settings › Connectors, Admin › Connected apps, the paste card), one line in server/src/chat/connect-paste.ts. Why: QA of #1176 on the QA server (see docs/REPOSITORY-RULES.md)
- Version impact: patch: fixes to screens that exist; no API, schema or migration change

## Goal

QA on qa.trina.app found five problems on a program's pages and card. Fix them so a program reads and works as the
plan (20261206-0834-paste-mcp-command-connect.md, PR-6) says.

## Scope

In:
1. Stop: the Status row says Stopped at once (Stop changes nothing of the connection, so the page never read it again).
2. A program's own words: its about line (personal / team, never "a shared account"), "Set up by the team" over a team
   connection's page in Settings instead of "Just for you", and a privacy line for team connections without "admins
   can't use your connection".
3. The settings a program reads (env names) on its page, values as ••••.
4. Status, Stop, Restart and the log in Settings for whoever manages the program (a team one too), as in Admin.
5. "Everyone" on the paste card for an owner or admin whose sign-in has not confirmed it's them yet, with a line and
   "Confirm it's you"; Connect for everyone still refused until then.

Out: Check again and Delete of a team connection stay in Admin.

## Steps

1. ProgramOnServer.tsx: state read again after Stop; the env names row; `[overflow-wrap:anywhere]` for the command.
2. ConnectionPage.tsx: `programManage` (i.canManage) for a program's own parts in Settings.
3. Connectors.tsx, admin/Integrations.tsx: program about lines; SettingsBar.tsx `SettingsTeamPage` for the scope line;
   the team privacy line.
4. connect-paste.ts: "Everyone" offered by role; ProgramConnectCard.tsx: the confirm-first line and button;
   PasteProgram.tsx: offered by role.
5. i18n in 6 languages; the mock's Stop changes nothing of the connection (as the server); tests; docs.

## Decisions

None (follows docs/decisions/20261206-paste-connect.md and the admin step-up decision 20261205-admin-step-up-mfa).

## Risks

Offering "Everyone" before a step-up: the server still reads the role and the confirmed sign-in on Connect
(connect-paste.ts, service.ts createProgram), so nothing is added for everyone without it.

## Tests

typecheck, check:i18n, the i18n unit tests, the full web unit suite, web/test/unit/program-card-step-up.test.tsx,
e2e program-settings and connect-program at 1440/390 light/dark, check:prepush.

## Result

As planned. PR: see the PR that links this plan.
