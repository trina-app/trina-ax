# New teams start with "AI command internet: all sites" on

- Date (UTC): 2026-12-07 02:31
- Branch: `feat/devenv-full-default-new-teams` (off `fix/devenv-net-one-card`, PR #1197)
- Status: in progress
- Where: server (`server/src/devenv/sites.ts`, one migration). Why: the dev-environment network default
- Version impact: patch (a default for teams set up after the update; nothing changes for an existing team)

## Goal

The owner (2026-12-07) said yes to the plan question in #1197: teams created after this release start with every
person's "AI command internet: all sites" (dev-env Full internet) on, like Claude Code, which is not sandboxed by
default. Existing teams and people stay as they are.

## Scope

In: the default for a person with no saved choice; a migration that keeps existing teams off; the admin policy.
Out: any change for an existing team or person; the per-host card (#1197).

## Steps

1. Setting `devEnv.fullDefault` (team-wide). Absent = the new default (on). `fullInternet()`: a person's saved row wins
   (on or off); with no row, the team default, and only while the team's "allow all sites" policy allows it (read time,
   as #1197).
2. Migration 710 (after #1197's 709; checked on dev before adding): where people exist and nothing is saved, save
   `false`. A fresh database runs it before anyone exists and saves nothing, so a team set up after the update starts
   on (the pattern of 142_a_shared_subscriptions_keep.sql). It flips nobody.
3. The admin turns the policy off: the team default is saved off too, so turning the policy on again later does not
   switch people on who never chose it.
4. Decision file, `changes/` file, tests: fresh DB (new team) on for a person with no row; migration keeps an existing
   team off; a saved off wins; policy off wins and saves the default off.

## Risks

A person in a new team never sees the warning dialog; the Settings section shows the "on" note with the file line, and
the admin policy can turn it off for everyone.

## Tests

`tests/unit/dev-env-full-epoch.test.ts` (extended), dev-env-srt, check:prepush.

## Result

(Filled in at the end.)
