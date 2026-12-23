# A step-up refusal is never a dead end: one shared handler, and the asked change goes on after "Confirm it's you"

- Date (UTC): 2026-12-23 06:24
- Branch: `fix/step-up-inline-dead-end`
- Status: in progress
- Where: web/src/lib (api.ts, a new stepUpRefusal.ts, the dialog's store), web/src/components (ui.tsx ErrorNote,
  LoadError, StepUpDialog, the inline errors outside Admin). Why: the refusal and its way out belong to the web's shared
  error path, so every screen gets the same thing (see docs/REPOSITORY-RULES.md)
- Version impact: patch: fixes dead ends of existing screens; no new feature, API or setting

## Goal

Owner, 2026-12-23 (a customer team's Drive page): "팀원 초대" showed the red "팀 설정이 바뀌는 일이라 먼저 본인 확인을
해 주세요…" with only "다시 시도", which is refused again. That read is GET /api/admin/team-link (admin endpoint, owner
set-up window only), fixed in LoadError by #1560 (on dev, not released yet). The same refusal still ends in a dead end
or in "Confirmed. Try that again now." elsewhere: inline error lines that keep only the text, the admin action toasts,
and every change refused for the step-up (the dialog opens, but the change does not go on). Who sees it: an owner or
admin of a hosted team whose sign-in has not confirmed it's them yet.

## Scope

In:
1. One shared handler, web/src/lib/stepUpRefusal.ts: `isStepUpRefusal(e)` (403 forbidden, reason step_up_required,
   outside Admin), `confirmThenRetry(retry)` (opens the existing step-up dialog; once this sign-in is confirmed, runs
   `retry`), `stepUpToastAction(e, retry)` (a toast's "Confirm it's you" action).
2. lib/api.ts: a change the person asked for (a write within GESTURE_MS of their click) refused with step_up_required
   waits for the dialog and is sent once more after the sign-in is confirmed there, so the caller just sees it work.
   Cancelled: the refusal comes back as before. Reads in the background still open nothing.
3. ErrorNote takes the error (`error`): a step-up refusal gets "본인 확인하기" in place of "다시 시도". LoadError,
   PackRows and the inline errors outside Admin that keep only the text (Invite a guest, Add connector for the team,
   the team AI ways of Connect AI) go through it; useAction/useActionOk toasts get the action.
4. Words: stepUp.requiredHere and stepUp.dialog.action said plainly (a team admin task, not only "changes team
   settings": showing the invite link is a read), all seven locales, en.ts first.
5. No way to confirm set up yet: the dialog already opens on the first-time setup (StepUp.tsx); the e2e walks it.
Out: the gate itself (GET /api/admin/team-link asks the step-up as every admin endpoint does: decision
20261213-admin-mfa-passkey-sms; reported, not loosened). Admin keeps its own step-up screen.

## Steps

1. lib/stepUpDialog.ts: the dialog's store (moved from StepUpDialog.tsx, re-exported there), `then` chained.
2. lib/stepUpRefusal.ts, LoadError on it.
3. api.ts replay of an asked write after the dialog confirmed; StepUpDialogHost answers the wait.
4. ErrorNote `error`; the inline surfaces; useAction toasts.
5. Words in en, ko, id, ja, zh, es (+ check:i18n).
6. Unit tests (web/test/unit/step-up-refusal.test.tsx), e2e web/test/e2e/invite-step-up.spec.ts: an admin needing the
   step-up opens Invite people, sets up and confirms, sees the invite message.
7. changes/step-up-inline-dead-end.md.

## Decisions

None new: follows "a refusal is never a dead end" (QA 2026-12-05, lib/api.ts) and
[20261216-step-up-dialogs](../../decisions/20261216-step-up-dialogs.md).

## Risks

A replayed write: only once, only after this dialog saw the sign-in confirm (never on a cached "confirmed"), only for a
body that can be sent again (string, FormData, URLSearchParams, Blob, none); the server refused the first one before it
ran (step-up is checked before the handler). Security unchanged: the server still decides.

## Tests

bun run typecheck, bun run check:i18n, web unit tests (step-up-refusal, step-up-qa, load-error, program-card-step-up),
the new e2e and team-link/invite e2e, bun run check:prepush.

## Result

(at the end)
