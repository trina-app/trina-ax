# One row per service in Connected apps: no dead twin, clear labels for real twins

- Date (UTC): 2026-12-11
- Branch: `fix/duplicate-connector-rows`
- Status: done
- Where: server/src/integrations/connections, server/src/chat/connect-service.ts, web/src (connector lists). Why: the
  connection rules and the lists that show them live there (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a bug fix in how a team connection is added and shown; no new setting, API or migration

## Goal

An owner saw two "Higgsfield" rows in Admin › Connected apps, one "Reconnect" and one "Connected", and could not tell
them apart. The first was a team connection added in November with a pasted key (now refused by the service). On
2026-12-10 the AI's connect card offered to fix that one with a key; the owner skipped it, and the AI then made "one more
connection" (`another`) that signs in. The dead one stayed, under the same name.

## Scope

In:
- Server: a new team connection at the address of a team connection that does not work is refused; the message says
  to reconnect or delete that one first. A second working one (another account) is still allowed.
- AI connect: `another` skips only working connections at the address and those of the other scope (a member still gets
  their own). An admin's `another` beside a broken team key connection of a service that signs in gets that connection's
  card with the sign-in; Connect switches that same connection to sign-in.
- Add again while a team sign-in connection waits for its first sign-in picks that one up (as a person's own does); an
  error that is only for now (timeout, 429, 5xx) never blocks; the 409 in Admin's Add dialog offers to open the broken one.
- Lists (Admin › Connected apps, Settings › Connectors): two rows with the same name get one short line under the name,
  the account when the service named one, else how it signs in and the day it was added.
- docs/CONNECTIONS.md: the rule.

Out: deleting the owner's leftover rows on potenlab (the owner does it by hand); a card that switches a key connection to
sign-in in place.

## Steps

1. Server guard in IntegrationService.create, with a unit test.
2. connect-service `another` and the key-vs-sign-in case, with unit tests.
3. Same-name line in ConnectorRow callers, six languages.
4. Unit test that Delete removes a broken team key connection and a failed team program.
5. docs/CONNECTIONS.md, changes note.

## Decisions

none (follows the existing "one connection per service, the same address picks the existing one" rules).

## Risks

No migration. Teams with two working connections at one address are not touched. Six app languages for the new lines.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, integration unit tests, `bun run check:prepush`.

## Result

Review round 1 (grade B): a member's `another` beside a broken team connection, an unfinished team sign-in blocking Add,
the key-to-sign-in switch on the card instead of sending the admin to Edit, PASSING errors, "Added {date}" alone with no
sign-in, the check and the insert in one transaction, and the 409's "Open that connection" in Admin's dialog.

Built as planned. Server: `service.ts` `noDeadTwin` (team create refused at the address of a broken team connection,
409 with its id). AI: `connect-service.ts` `another` keeps broken ones as "the same", and a broken key connection of a
service that signs in gets a plain refusal naming Admin. Web: `twinLines` in Admin › Connected apps and Settings ›
Connectors (own and team lists). Delete already worked for both kinds of leftover (a team key connection, a failed team
program): covered by the new lifecycle test and connector-srt's program removal tests. Tests:
connect-lifecycle (new case), web connector-twin-lines, ten connection test files (238 pass), check:prepush OK.
