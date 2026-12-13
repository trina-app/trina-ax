# The admin step-up asks only before the team's Google data connections

- Date: 2026-12-07
- Status: superseded by [20261213-admin-mfa-passkey-sms](20261213-admin-mfa-passkey-sms.md)
- Supersedes: the "administrative interface" rule of [20261205-admin-step-up-mfa](20261205-admin-step-up-mfa.md) (what
  asks for the step-up, the Welcome's setup window, the member view, management needing a stepped-up sign-in, mcp:admin
  needing one). Its methods (authenticator, Google 2-Step, text message, recovery codes), trusted devices, locks,
  revokes and the self-hosted `MYCEL_ADMIN_STEP_UP=off` switch stay as they are.
- Branch: fix/step-up-google-data-only (the owner, 2026-12-07: a new team's owner was asked for two-step verification
  during signup, the Welcome and connecting the team's Claude)

- **Ask (owner, 2026-12-07):** "We start fresh and sign up, and it asks for 2FA? Why?" Then: step-up is needed only when
  an owner or admin uses or manages the team's Google data connection; not for Admin in general, not for AI providers,
  not for signup or onboarding.
- **Rule:**
  - Signing in never asks. Members are never asked.
  - Only endpoints tagged `stepUp: 'google-data'` in the contract ask an owner's or admin's sign-in for a step-up
    (`403`, `params.reason` `step_up_required`; `server/src/http/route.ts enforceAuth`). They are every admin endpoint
    that connects, reconnects, changes the access of, reads the data of or removes a team Google data connection, or
    changes the Google app those connections run on:
    - a Drive shared with the team: `listDriveShares`, `authorizeDriveShare`, `completeDriveShareFlow`,
      `driveShareFolders`, `updateDriveShare`, `stopDriveShare`;
    - the team's shared Gmail, Calendar, Docs or Sheets account: `authorizeGoogleAppTeam`, `googleAppTeamFlow`,
      `cancelGoogleAppTeamFlow`, `completeGoogleAppTeamFlow`, `setGoogleAppTeam`, `removeGoogleAppTeam`;
    - the Google app (OAuth client) of the team's Google connections: `setDriveClient`, `setGoogleAppClient`,
      `setGoogleOwnApp`, `removeGoogleOwnApp`.
  - One in-handler path asks the same: the ownership handover (`transferOwnership`) when it ends a Drive shared with
    the team or the team's shared Gmail, Calendar, Docs or Sheets account (`requireGoogleDataStepUp`).
  - The person's own step-up methods changed with one already (`stepUp: 'method'`: new recovery codes, removing the
    authenticator or the text-message number; adding or changing one) and an owner's or admin's password change once
    they have a method ask too, so a stolen sign-in cannot swap the factor that guards the Google data.
  - Everything else never asks: Admin (members, groups, invites, settings, backups, AI providers, connectors other than
    the team's Google ones, audit), the Welcome, AI tools and in-process management (`canManage`, `sessionCanManage`
    and the principal's `manage` are the role), the MCP `mcp:admin` scope, the Google status reads
    (`driveAdminStatus`, `googleAppsAdminStatus`, `googleOwnApp`), the switches for members' own Google
    (`setDriveMembers`, `setGoogleAppMembers`), a person's own Google connections (Drive, Gmail, Calendar, Docs,
    Sheets: user endpoints), members' chat use of the team's Google connection, and Google sign-in.
  - The first time an owner or admin reaches the team's Google data, the refusal opens the step-up dialog anywhere in
    the app (Admin included), with the first-time setup when they have no method (the password, trust on first use).
- **Why:** CASA 3.3.1 concerns the Google data we hold under our OAuth client's restricted scopes. Guarding every admin
  page stopped new owners in their first minutes (signup, the Welcome, the team's Claude) for no data that needs it;
  the step-up now stands exactly in front of the team's Google data, where it is enforced on every endpoint that reaches
  it (one contract tag, one gate, one test that walks the contract).
- **Left out:** generic MCP connections an admin adds by address to a Google-run server with their own OAuth app (not
  our client, not the built-in Google connectors); the Welcome-window code inside a few handlers (`welcome-open.ts`
  callers), now never reached for an owner or admin, is removed in a follow-up.
- **Tests:** `tests/unit/a-admin-step-up.test.ts` walks every admin and owner endpoint (google-data and method ask,
  every other never; the list is pinned); `tests/unit/a-step-up-google-data.test.ts`: a new owner's signup, the
  Welcome's calls, every Admin read with zero `step_up_required`, the team's Claude API key and subscription with no
  factor, the first team Google connection asks and the factor is set up right there, a member is never asked, a
  member's own Google and Google sign-in change nothing, the handover ending a Drive share asks.
- **Version impact:** minor (owners and admins stop being asked outside the team's Google data).
