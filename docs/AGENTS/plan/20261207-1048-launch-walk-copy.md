# Launch walk: plain words and small fixes for a new team's first minutes

- Date (UTC): 2026-12-07 10:48
- Branch: `fix/launch-walk-copy`
- Status: done
- Where: web/ (onboarding, Home, auth, settings dialog). Why: a production walk before launch found new-customer
  screens that stop or confuse someone with no AI account yet (see docs/REPOSITORY-RULES.md)
- Version impact: patch (wording and small display changes on existing screens; no new setting, API or data)

## Goal

A new owner who has never connected an AI can see what to do next, read the subscription warning without legal
jargon, and walk the first-run steps without losing the rest of them.

## Scope

In:
1. Home, send pressed with no AI: the line under the box becomes a visible notice with a "Connect AI" button
   (owner/admin: the team's ways; a member who may connect their own: their own), not a small grey line.
2. The subscription-sharing warning (welcome step, Admin): the same meaning in plain words, and its button is not a
   red "danger" button.
3. Under the welcome step's "Connect with an API key": one help line on where to get a key and who bills it.
4. First-run steps: "Do this later" on the AI step puts off only that step (and Company, which needs AI) and goes on
   to the next step, instead of leaving the whole wizard.
5. A phone's step bar says "Step 5 of 5: Invite", not "5/5 Invite" (read as "5 of 5 invited" next to "0 of 3
   people").
6. The invite step: while the link and message are made, a spinner with "Writing your invite message…", not a blank
   skeleton.
7. The username hint says the rule in plain words and that the name can be in any language.
8. The source link on sign-in pages reads "Source code (AGPL-3.0)"; it stays under the card (AGPL-3.0 section 13
   needs the offer to stay visible to everyone using the server).
9. The My setup card on a narrow (phone-width) window hides "Open the desktop app".

Out: connection logic, the CP pages (separate deploy), Korean letters in usernames (the server's login and every
client check the same rule: too wide for launch day), plan/upgrade/move/step-up screens (other branches).

## Steps

1. Strings in all six languages; Composer `blockedAction`; ConnectAiPanel help line; Welcome AiStep later.
2. Unit tests touched: welcome, connect-ai, home-no-ai, member-welcome.
3. `bun run typecheck`, `bun run check:prepush`, the touched unit tests.

## Decisions

- "Do this later" on the AI step no longer leaves the steps: the later steps (Skills, Team files, Team tools, Invite)
  work without AI, so only Company is put off with it.

## Result

All nine items shipped as planned. Korean letters in usernames stayed out (the hint now explains the rule). The CP's setup-page words ("about 5 minutes", step names, the admin chip, the plan hint) are a separate trina-cloud change.
