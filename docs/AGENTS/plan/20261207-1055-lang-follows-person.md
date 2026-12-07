# An invited teammate opens the team in the language they read
- Date (UTC): 2026-12-07 10:55
- Branch: `fix/lang-follows-person`
- Status: done
- Where: web/ (invite and team link pages), server/ (invite details), shared/ (API). Why: launch walk P8, a teammate in
  a Korean browser joined an English team and read English (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a fix of which language a join page and the new account start in; one optional API field

## Goal
One chosen language follows the person. A member invite opened the page in the team's language, and the new account
kept no language of its own, so a teammate who reads Korean met an English app (launch walk P8, s27). A guest already
got their browser's language; a member did not.

## Scope
In:
- The invite details (`GET /api/invites/:token`) say the invite's language: the inviter's own language, else the team's.
- The invite page and the team link page, for members and guests alike, start in: the language picked in this browser;
  else the invite's (or the team's) language when the browser lists it; else the browser's first language we have;
  else the invite's (team's) language.
- Joining (password or Google) saves the language the page was read in as the new account's own language when it is
  not the team's (or the one picked in this browser); in the team's language the account follows the team as before.

Out: the console (trina-cloud) and the website (trina-ax-website) carry the same choice there in their own PRs. No mail
goes out from the team server for invites.

## Steps
1. Plan (this file).
2. shared: `InviteInfo.locale` (optional). server: inviteInfo fills it.
3. web: `joinPageLocale()` in i18n; AcceptInvite and TeamJoin use it and send the page's language on join.
4. Unit tests; changes/lang-follows-person.md.

## Decisions
None new. Extends "guest walkthrough S10" (a guest's page in their browser's language) to members.

## Risks
No migration. An older server sends no `locale`: the page falls back to the team's language as before. Five app
languages: no new text.

## Tests
`bun run typecheck`, `bun run check:prepush`, web unit tests for i18n and the join pages, server unit tests for invites.

## Result
Built as planned, PR #1227. Review: the join pages respect the desktop app's language (signedOutPick), the team
link compares with the team default, the security case allows `locale`, and a join in the team's own language keeps
the account following the team.
