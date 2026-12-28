# A read refused for the step-up offers "Confirm it's you" (Invite people and every LoadError)

- Date (UTC): 2026-12-22 08:47
- Branch: `fix/invite-dialog-step-up`
- Status: done
- Where: web/src/components/LoadError.tsx, web/src/components/ui.tsx. Why: the shared error notice is where a refused
  read ends up, so one change covers Invite people and every other place that uses it (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a fix to an existing screen, no new feature or API

## Goal

On a hosted team the owner and admins confirm it's them before admin work (server/src/auth/step-up-off.ts). Opening
"Invite people" (팀원 초대, Team member tab) before that showed the red "팀 설정이 바뀌는 일이라 먼저 본인 확인을 해
주세요" with only "다시 시도", which fails again: a dead end. The team link's read (GET /api/team-link,
TeamLinkPanel through Loadable → LoadError) is a read, so the automatic step-up dialog (only for writes the person asked
for, lib/api.ts onStepUpActionRefused) never opens.

## Scope

In: LoadError, for an error that is 403 forbidden with params.reason step_up_required outside Admin (Admin shows its own
step-up screen), shows the red note with "본인 확인" (existing key stepUp.confirm) in place of "다시 시도". The button
opens the step-up dialog (components/stepup/StepUpDialog.tsx openStepUp('action', retry)); once it is confirmed, the
place reads again by itself. Every place that uses LoadError / Loadable gets it.
Out: the guest half's own reads (the guest limit read falls back to null and the form goes on; Create link is a write,
which opens the dialog by itself already).

## Steps

1. ErrorNote takes an optional label (and test id) for its button.
2. LoadError: step_up_required outside Admin → ErrorNote with stepUp.confirm → openStepUp('action', onRetry).
3. Test in web/test/unit/load-error.test.tsx: the button, the dialog opens, the read runs after the confirm.
4. changes/invite-dialog-step-up.md.

## Decisions

None (follows the QA 2026-12-05 rule "a refusal is never a dead end", lib/api.ts).

## Risks

No new strings. Inside Admin nothing changes. The dialog's own "then" runs only when the dialog saw the sign-in confirm,
so a refused read cannot loop.

## Tests

bun run typecheck, web unit tests (load-error, step-up), bun run check:prepush.

## Result

Built as planned. The team link's read (GET /api/admin/team-link, admin, stepUp 'setup') is the read that was refused;
the Guest tab's reads (rooms, projects, the guest limit) are member reads with no step-up. ErrorNote takes
`retryLabel`/`retryTestId`; LoadError gives a step_up_required refusal outside Admin "본인 확인하기", which opens the
step-up dialog and reads the place again once the dialog saw the sign-in confirm. With no way to confirm enrolled yet,
the dialog shows the first-time setup (StepUp.tsx Setup) and the read runs after it.
