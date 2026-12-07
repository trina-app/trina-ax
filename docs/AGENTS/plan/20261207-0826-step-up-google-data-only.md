# The admin step-up asks only before the team's Google data connections

- Date (UTC): 2026-12-07 08:26
- Branch: `fix/step-up-google-data-only`
- Status: in progress
- Where: server (auth, http gate, Google routes), shared (contract), web (step-up dialog, Admin). Why: the owner's
  complaint that a new team's owner is asked for two-step verification during signup and setup.
- Version impact: minor. Owners and admins no longer confirm a second factor for Admin in general; the gate moves to
  one tagged set of endpoints.

## Goal

A new owner signs up, walks the Welcome and opens Admin without being asked for two-step verification. The second
factor (CASA 3.3.1) is asked only when an owner or admin uses or manages the team's Google data connections: a Drive
shared with the team, and the team's shared Gmail, Calendar, Docs or Sheets account. The first time they do that they
set up the factor right there (the existing step-up dialog and its first-time setup).

## Scope

In:
- Contract tag `stepUp: 'google-data'` on every admin endpoint that connects, reconnects, changes the access of, reads
  the data of, or removes a team Google data connection, or changes the Google app (OAuth client) those connections
  run on. The route gate refuses only those for a sign-in that has not stepped up.
- The ownership handover ending a Drive share (a team Google connection) needs the same step-up.
- `canManage` / `sessionCanManage` become role checks (no step-up), so in-process management (chat tools, project
  members, skills, guest invites, the Welcome) never asks.
- The old tags `setup`, `member-view` and `own` and the Welcome window in the route gate go: nothing else asks.
- Web: Admin no longer shows the step-up screen on open; a refused Google-data action opens the step-up dialog
  anywhere (Admin included), and Admin's Google cards ask for the step-up before showing a team Google connection.
- A person's own Google (Drive, Gmail, ...), members' chat use of the team connection, and Google sign-in never ask.
- `MYCEL_ADMIN_STEP_UP=off`, trusted devices, methods, recovery codes: unchanged.

Out:
- Removing the now-unused Welcome-window code inside handlers (`welcome-open.ts` callers): a follow-up cleanup.
- Generic MCP connections an admin adds by address to a Google-run server (own OAuth app): not the built-in Google
  connectors, not gated here.

## Steps

1. Plan (this file).
2. Contract tag + route gate + `canManage` role-only; handover check.
3. Web: Admin layout, dialog host, Google admin cards, Welcome end screen.
4. Decision file superseding the "administrative interface" rule of `20261205-admin-step-up-mfa.md`; `changes/` note.
5. Tests: the contract walk (google-data gated, every other admin endpoint not), a fresh owner's signup → Welcome →
   Admin with no `step_up_required`, the first team Google connect asks and enrols, a member's own Google changes
   nothing, Google sign-in alone asks nothing; update the step-up suites to the new rule.

## Decisions

`docs/decisions/20261207-step-up-google-data-only.md`, superseding the administrative-interface rule of
[20261205-admin-step-up-mfa](../../decisions/20261205-admin-step-up-mfa.md).

## Risks

Security: the step-up no longer protects Admin in general (members, groups, settings, backups, the MCP `mcp:admin`
scope). This is the owner's decision; the CASA answer is revised to match. No migration.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:prepush`, the step-up unit and security suites, the web unit
suite, the web e2e for the two-step and Welcome flows.

## Result

(filled in at the end)
