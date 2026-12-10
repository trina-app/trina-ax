# Welcome and the chat connect card never ask for the step-up to show the team Drive

- Date (UTC): 2026-12-07 10:30
- Branch: `fix/welcome-no-drive-step-up`
- Status: in progress
- Where: shared (DriveAdminStatus), server (google-drive/admin-setup.ts), web (GoogleTeam.tsx, DriveShares.tsx).
- Version impact: patch. A bug fix: a new hosted owner's Welcome and chat card stop reading a gated endpoint on open.

## Goal

#1214 gates `listDriveShares` (stepUp 'google-data'). `useGoogleTeam` (Welcome tools step, chat connect card) read it on
open whenever Drive is set up, which is always on a hosted server, so a fresh owner got 403 step_up_required and the
team Drive row vanished. Seeing whether the team Drive is connected must not ask; only managing it does.

## Steps

1. `GET /api/admin/google-drive` (not gated) gains `teamShare`: the first working share (else the first) as id, name,
   account, status, usedBy, nobody. No folders, no rule.
2. `useGoogleTeam` and `googleTeamOn` read only the status endpoints; no share: the plain "connect" option.
3. `listDriveShares` stays gated, for Admin only. The dialogs opened by a click still call the gated endpoints.
4. Tests: a fresh owner with Drive set up reads every status call with no step_up_required; the three files name no
   google-data endpoint; the summary carries no folders.
