# Admin step-up: fixes from the QA of phase 1

- Date (UTC): 2026-12-05 16:28
- Branch: `fix/admin-step-up-qa`
- Status: done
- Where: server/src/auth, server/src/routes/auth.ts, server/src/http/route.ts, server/src/onboarding, the AI tool layer
  (server/src/chat), shared/src/api, web (step-up screen, Welcome, Settings › Security, i18n). Why: the step-up, its
  gate and its screens live there (see docs/REPOSITORY-RULES.md).
- Version impact: **none**. Reason: part of 0.39.0 (phase 1, PR #1094), not released yet.
- Builds on: [20261205-0035-admin-step-up-mfa.md](20261205-0035-admin-step-up-mfa.md) (phase 1).

## Goal

The QA of phase 1 (owner, admin and member at 1440 and 390, light and dark, English and Korean) found places where
the step-up blocks what it must not, or leaves a dead end. The owner's rules that bind every fix:

- The Welcome and onboarding never ask for the step-up.
- Normal app use is never blocked.
- Plain words: the people are not developers.
- Fix the class, not the single case.

## Scope

In:

1. **Recovery codes refused after 5 wrong authenticator codes.** The per-sign-in limiter (`withCodeLimit`, key
   `mfaKey(session)`) counted every code, so 5 wrong authenticator codes refused a recovery code before the lock
   logic ran.
   - Recovery codes (and anything that is not 6 digits) get their own per-sign-in limit (`mfa-recovery` key, 5 in 15
     minutes); authenticator codes keep theirs. Wrong recovery codes no longer count towards the authenticator's
     sign-in and person locks; authenticator failures never refuse a recovery code. Confirm with Google is not a code
     and is never refused by these limits.
   - Every 429 of the code limit carries a step-up reason and the real wait: `params.reason` `step_up_wait` (the
     rolling limit) or `step_up_locked` (the lock), `params.minutes` (whole minutes, at least 1) and `retryAfter`
     (seconds). The screen says "Try again in 15 minutes" with the real number, never "shortly", and points to the
     other ways that still work.
   - docs/CASA-ADMIN-MFA.md step 5 says what really happens (PR #1106 edits the same file: whichever merges second
     adjusts).
2. **The Welcome hit step-up 403s.** Fixed as a class:
   - The owner's own Welcome state is never gated: `getWelcome` and `updateWelcome` (the steps' progress, the end
     screen seen, the ✕) carry `stepUp: 'own'`; only `landing` (the skill the team link opens for people who join)
     still needs a step-up outside the setup window.
   - Every **read** the Welcome and its end screen make (contract `stepUp: 'setup'`, method GET) also answers in the
     **done window**: the owner's Welcome finished less than 1 hour ago and its end screen not yet marked seen
     (`welcomeDoneWindowOpen`). Read-only status: no write is allowed in the done window.
   - Setup endpoints the Welcome calls that were missing from the list (the grep of every web call made from
     onboarding components): `slackAdmin` (tools step and end screen), the team AI connection the AI step opens
     (`listCredentials`, `createCredential`, `checkCredential`, the Claude/ChatGPT subscription sign-in:
     `startCredentialLogin`, `getCredentialLogin`, `submitCredentialLoginCode`, `cancelCredentialLogin`), the team
     link's `updateTeamLink` and `revokeTeamLink` (invite step), and `updateGroup` (team files step: "add them to the
     group"). The pinned list in the contract test is updated; each is a reviewed choice.
   - The end screen's "Do it now" (지금 하기) and every way from the Welcome into Admin: when the setup window is closed
     and this sign-in has not confirmed, they open the step-up first (in a dialog, with Cancel as the way back), then
     the step.
   - The end-screen facts ignore a refusal (a fact is left out), never an error line.
3. **The lock screen offered only "Check again".** It now offers the ways that still work while locked: "Use a
   recovery code" and "Confirm with Google" (when Google is linked).
4. **Step-up refusals outside Admin were dead ends** (the password change showed the Admin wording).
   - The password change of an owner or admin without a step-up says why in its own words, with an inline "Confirm
     it's you" that opens the step-up there (or the first-time setup when the person has no method yet).
   - Generalized: a click (a write) refused with `step_up_required` anywhere outside Admin opens the step-up dialog
     (one host, `StepUpDialogHost`); reads in the background never open it. The generic error line no longer says
     "in Admin".
5. **AI admin tools hid the step-up reason** (`change_project_members` answered `project_not_found` and the AI told the
   admin to create the project). Every manage-gated tool answers the step-up message when the person is an owner or
   admin whose requesting sign-in has not confirmed, before any "not found" that the missing step-up caused. A test
   walks the tool layer.
6. **Wording and layout:**
   - Settings › Security on a phone: noun titles: "Recovery codes" (10 left · Make new codes), "Trusted devices" (with
     Forget all), "Authenticator app" (On · Remove). Same in every language.
   - Trusted devices: browser, system and when last used ("Chrome on macOS · used today"), never "Web browser" twice.
   - The setup key: 4-character blocks in monospace that wrap only between blocks (no lone character on a line at 390
     px).
   - The checkbox rows line up with their text.
   - Recovery codes shown once: after a reload before "Continue" the screen says plainly that they cannot be shown
     again and offers "Make new codes" (Settings › Security). No plaintext codes are kept on the server; the browser
     keeps only a "codes were on screen" mark in this tab's session storage.
   - en.ts first, then es, id, ja, ko, zh; Korean in natural 해요체.

Out: SMS (phase 1b); any change to which endpoints are management outside the Welcome.

## Steps

1. Server: the code limits and 429 params; `stepUp: 'own'`, the done window, the setup list, `markWelcomeDoneShown`;
   the AI tool layer.
2. Web: the code form's wait, the lock screen, the step-up dialog host and inline action, the password form, the
   Welcome end screen and "Do it now", Settings rows, device names, setup key, checkboxes, the reload line.
3. i18n in six languages; docs/CASA-ADMIN-MFA.md step 5; the changes note; `bun run docs:api`.
4. Tests, then the QA scripts again on a local server.

## Decisions

None new. This applies [20261205-admin-step-up-mfa](../../decisions/20261205-admin-step-up-mfa.md) ("the Welcome never
asks", "a wrong code never ends a sign-in", "recovery codes and Confirm with Google work while locked").

## Risks

- More endpoints answer an owner without a step-up during the Welcome (AI connection, team link edits, group members).
  Bounded as before: the owner only, no method yet, team under 7 days old, Welcome not finished. The done window is
  reads only and lasts at most 1 hour.
- No migration.
- Six languages; phone and computer widths; light and dark.

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run docs:api`.
- Unit: recovery code works after 5 wrong authenticator codes and while locked; 429 params (reason, minutes); the
  setup and own lists pinned; the done window (reads yes, writes no, closed after the mark or 1 hour); every manage-gated
  AI tool answers the step-up message.
- `tests/security`: the done window never lets a write through; recovery limit holds.
- Web unit: the code form's wait text, the lock screen's ways, the dialog host opens on a refused write only, device
  names, the setup key blocks.
- The QA scripts of phase 1 again on a local server (390 and 1440): before/after screenshots.

## Result

Built as planned on `fix/admin-step-up-qa`, with one change: no new endpoint for the end screen's mark; `updateWelcome`
became `own` instead (a separate endpoint would have left the ✕ and the progress writes behind the step-up).

- Server: `mfa-recovery` per-sign-in limit; 429 `step_up_wait` / `step_up_locked` with `minutes`; `stepUp: 'own'`;
  the done window (`welcomeDoneWindowOpen`, reads only, 1 hour, until `doneShownAt`); 11 endpoints added to the setup
  list; `chat/step-up.ts` and the management-gated tools (change_project_members, change_folder_access, move_files,
  move_skill, skill_files, AI skill edits, team connect_service).
- Web: the lock with the other ways; the wait in minutes; `StepUpDialogHost` (refused writes the person asked for,
  the password form, the Welcome's "Do it now"); the end screen marks itself seen after its reads; Settings rows,
  device names, setup key blocks, `CheckRow`, the reload notice; six languages.
- Docs: docs/CASA-ADMIN-MFA.md step 5 (PR #1106 edits the same file), `changes/admin-step-up-qa.md`.
- Local QA on a hosted dev server (390/1440, light/dark, en/ko): every finding above checked again.
