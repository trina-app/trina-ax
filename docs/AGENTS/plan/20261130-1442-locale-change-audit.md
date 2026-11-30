# Log every change to a person's language; the offline page stops writing the app's language

- Date (UTC): 2026-11-30 14:42
- Branch: `fix/locale-change-audit`
- Status: done
- Where: server (auth/users.ts, admin/settings.ts, admin/audit.ts), web/scripts/product-pages.ts. Why: a QA run saw a
  hosted team owner's "follow the team (ko)" turn into "en" with nobody signed in, and nothing showed who or what did it
  (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A fix: an audit row for language changes and an offline page that no longer changes the
  desktop app's language; no new API, setting or migration.

## Goal

Every change to a person's language leaves a trace, so the next unexplained flip can be traced to its writer. And one
known way the desktop app's language changes by itself goes: the offline page ("can't reach the team") pushed the
device language into the desktop app when nothing was stored on that origin (a Korean app on an English Mac turned
English while a free team slept).

## Scope

In:
- One `audit_log` row (action `user.locale`) per change: actor, target person, `from`/`to` (`locale`, `followsTeam`),
  `source` (`self`, `admin`, `system`). Writers of `users.locale` / `users.locale_follows_team`:
  - `setUserLocale` (PATCH /api/me = self; PATCH /api/admin/users/:id = admin, or self when an admin edits themselves);
  - `syncFollowingLocales` (followers moved by a new team default, actor = who changed it; the start-up catch-up, no
    actor) = system. `updateTeamSettings` takes the actor.
  - Creation (`insertUser`) is not a change and is not logged.
- The admin audit list label `audit.act.user.locale` in the six web languages.
- The offline page reads stored language, then `mycelDesktop.locale`, then the device; it never calls
  `mycelDesktop.setLocale` (it has no language picker).

Out: finding the actual cause of the QA flip (this makes the next one visible); a language picker on the offline page.

## Steps

1. `admin/audit.ts`: `auditLocaleChange` (no row when nothing changed). `auth/users.ts`: `setUserLocale` takes
   `{ actor, source }`, reads the row before, audits.
2. `admin/settings.ts`: `syncFollowingLocales(db, actor)` audits each moved follower; `updateTeamSettings(db, patch,
   actor)`; the admin settings route and setup pass the actor.
3. `web/scripts/product-pages.ts`: read `mycelDesktop.locale`, drop the `setLocale` call.
4. Tests: `tests/unit/a-locale.test.ts` (rows for self, admin, system; none for a no-op), new
   `tests/unit/offline-page-locale.test.ts` (runs the built offline script with a fake bridge).

## Decisions

None.

## Risks

No migration (audit_log exists). A team default change writes one row per follower (teams are small). The offline page
change only affects which language it shows before the team answers; an app with a stored language keeps it.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run test:unit` (a-locale, push-locale, push-label,
push-preview-slack-rule, product-name, offline-page-locale and the rest).

## Result

Built as planned. `setUserLocale` now requires `{ actor, source }` (no default), so a future writer has to say where a
change came from; the tests that call it directly pass `system`. An admin editing their own language is logged as
`self`. `bun run typecheck`, `bun run check:prepush` and 21 unit files for the touched areas (306 tests) pass. The
new offline-page test fails on the old page (4 of 5). PR: see the branch `fix/locale-change-audit`.
