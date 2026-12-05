# Admin step-up: a second factor to open the admin interface, not to sign in

- Date (UTC): 2026-12-05 00:35
- Branch: `fix/admin-step-up-mfa`
- Status: draft (plan only; the owner reviews it before any code)
- Where: server/src/auth, server/src/http, shared/src/api, web; phase 2 also mobile and push-gateway. Why: sign-in,
  the endpoint gate and the admin screens live there (see docs/REPOSITORY-RULES.md)
- Version impact: **minor** (recommended 0.39.0). Reason: an admin sees a new step and new screens, and the team switch
  "Require two-step sign-in" is removed. docs/RELEASE-CI.md "Version numbers" makes a visible UI/UX change MINOR. The
  owner asked for 0.38.2; that is possible only if the release is framed as a security fix. Owner decision (D1).

## Goal

CASA 3.3.1 reads: "administrative interfaces enforce MFA for all administrative accounts". Today the second factor is
a sign-in gate, and it is opt-in. The `personal` default asks nobody who has not enrolled
(docs/decisions/20261202-admin-mfa-opt-in.md). The `google` level asked everyone only while Google data was connected,
and #1068 narrowed that. So most owners and admins never pass a second factor, and the CASA rule fails.

New rule, the same on every server:

1. Owners and admins sign in with a password or Google and use the app as members do. Ordinary use has no code step.
2. Opening the **admin interface** needs a second factor in this sign-in ("step-up"). The admin interface is every
   endpoint whose contract auth is `admin`, `admin-reauth`, `owner` or `owner-reauth` (194 today, listed below), every
   admin page, and every in-process admin action listed below.
3. After a passed factor, the device stays trusted on a sliding window: every admin use renews it. It ends after N days
   without admin use (proposed N = 30) or when it is revoked.
4. Factors:
   - Phase 1 is the authenticator app (TOTP) plus recovery codes, and **"approve from a device you already trust"**
     (Google's "Is this you?"), shown in the app on that device.
   - Phase 2 delivers the same approval by push when the app is not open.
   - E-mail codes are never a factor (NIST SP 800-63B: e-mail is not an out-of-band channel).
   - **No passkeys (WebAuthn) anywhere, ever** (owner, 2026-12-05).
5. The first time an admin opens Admin without a factor, setup is explained in plain words. They are never locked out
   of the normal app, and the owner can always recover (recovery codes, then `mycel-ctl mfa-reset`).
6. Kept from #1068: an owner's or admin's password reset or reset link drops the person's own Google tokens
   (`takePersonalGoogle`, audit `user.google_data_dropped`).

## What survives of today's levels (proposal)

| Today | After | Why |
|---|---|---|
| `off` (demo, `MYCEL_DEV_NO_MFA` local dev, unit-test harnesses) | kept: no step-up | no real data; never reachable by a setting |
| `personal` (asked at sign-in once enrolled) | **removed as a sign-in gate**. The authenticator is used for step-up only | otherwise every admin, who must enrol now, is asked at sign-in, which breaks rule 1 |
| `team` (`auth.adminMfa` switch) | **removed** (switch and endpoint). The stored setting is ignored, not deleted, so a rollback reads it | step-up is always on, so the switch has nothing left to turn on |
| `google` (Google data / team Google) | **removed**, with `teamGoogleConnected`, `GoogleMfaNote`, `*Google` texts | step-up applies to every server |
| `server` (`MYCEL_ADMIN_MFA=required`) | the variable becomes a no-op with a start-up notice ("no longer needed: owners and admins always confirm before Admin") | nothing can turn step-up off, and no setting may weaken it |
| sign-in "Trust this device for 30 days" | becomes the step-up trusted device (sliding, below) | same table, same cookie |

Optional, not in phase 1: a per-person "also ask me at sign-in" switch for people who want the old behaviour.

## Trusted device

- Reuses `mfa_trusted_devices` (138_a, 139_a): `token_hash`, `bound` (person, password hash, authenticator),
  `expires_at`, `last_used_at`, and the `__Host-mfa_device` cookie (HttpOnly, Secure, SameSite=Lax). The desktop app
  keeps it in the team's partition and the phone app in its WebView cookie store; both work today.
- A step-up that passes TOTP (never a recovery code) trusts the device by default. A "This is a shared computer" tick
  leaves it untrusted. The phone and desktop apps never show the tick.
- **Sliding:** an admin request from a sign-in that was stepped up through a device renews that device:
  `expires_at = now + N` and `last_used_at = now`, written at most once an hour per device. The sign-in records which
  device it used, in memory or in a new `sessions.mfa_device` column (decided in step 2).
- A new sign-in on a trusted device is stepped up at once, as today, audited `auth.mfa_trusted_device_used`.
- **Revoked on:** password change or reset; authenticator reset, or a new enrolment (`bound`, already true); any role
  change; disabled or deleted; "Sign out of all devices" (`endUserSessions`); "Forget trusted devices" in Settings ›
  Security (exists); **new:** the owner revokes a person's devices in Admin › Members ›
  person (audited `auth.mfa_trusted_devices_revoked`). Revoking also clears `sessions.mfa_at` on that person's sign-ins,
  so an open sign-in loses step-up at once (`closePendingSockets` style for admin-only events).
- **New device or browser:** asked, because the cookie is per device. Optionally the owner and the person get a
  notice "two-step confirmed on a new device" (existing `notifySignInChange`).
- **Absolute cap (ASVS check):** ASVS 4.0.3 V3.3.2 says: "If authenticators permit users to remain logged in, verify
  that re-authentication occurs periodically both when actively used or after an idle period". At L1 the period is
  30 days. 2FA at re-authentication is optional at L2 and required only at L3. My reading:
  - L1 asks for periodic re-authentication, not a second factor at it.
  - Our sessions already end 30 days after sign-in (`SESSION_TTL_MS`, absolute, never extended), so the password or
    Google is proved again at least every 30 days even while the device stays trusted.
  - So a sliding device trust passes L1 as is, and the minimal way to satisfy the cap is to keep `SESSION_TTL_MS`
    absolute at 30 days.

  If the assessor reads V3.3.2 as covering the second factor too, the minimal fix is an absolute device cap: a device
  is asked again 30 days after its last real factor entry, whatever the use. That is one more column (`trusted_at`) and
  one comparison. **To check:** the CASA ASVS profile TAC uses (CASA tier 2 maps to ASVS L1 plus selected L2), against
  the exact current text, before release (D2). I did not have the CASA document in this session, so the quote above is
  ASVS 4.0.3 as I know it.
- N = 30 days without admin use (proposal, D3). Shorter (14) costs admins little, since a trusted device renews on use.

## Approve a new device from a trusted one (Google's "Is this you?")

Any new device can be approved from any device already trusted: computer to phone, phone to computer, browser to
browser. The phone case: an admin on the phone app, or a phone browser, opens an admin page for the first time on that
phone.

1. The step-up screen on the new device offers "Approve on your other device" first, when the person has another
   trusted device used in the last N days. It shows a 2-digit number. "Use your authenticator app instead" and "Use a
   recovery code" are the fallbacks.
2. Every trusted device of the person with the app open (a live realtime connection from a stepped-up sign-in that
   carries a valid device cookie) shows a prompt. It says "Is this you? Someone is opening Admin on a new device
   (iPhone app, Chrome on Windows …, from <network>)". It offers three numbers and Deny. Picking the number the new
   device shows approves. The wrong number or Deny refuses, which is audited, and the owner is told when it was Deny.
3. The new device's sign-in is stepped up (`sessions.mfa_at`) and the device becomes trusted, on the same sliding
   renewal as any other.
4. Limits:
   - A request lives 2 minutes and is used once.
   - At most 3 open requests per person in 10 minutes, against prompt fatigue.
   - The approving request must carry its own valid device token. Being signed in is not enough, and neither is a
     recovery-code step-up.
   - It runs through the same per-network code limits as the code step.
   - In phase 2 the same request also goes by push to the person's phone app, so the phone need not be open.
5. Records: a table `mfa_approvals` (id, person, requesting sign-in, number hash, created, expires, status, approving
   device), additive migration `140_a`. Audit rows `auth.mfa_approval_requested`, `_approved`, `_denied`.

Why it counts as a second factor (CASA 3.3.1, NIST 800-63B):

- The approving device holds a secret (the device token, only its hash on the server) that it got only after a real
  factor was passed on it. Approving proves possession of that device.
- Number matching binds the approval to this request, which is NIST's out-of-band pattern (5.1.3.2: the approval is
  tied to the session that asked).
- Every trust chain starts at a passed authenticator code, and a password change, an authenticator reset or a role
  change ends every device at once (`bound`, 139_a).
- Weakness, said plainly: a browser's device token is a cookie (HttpOnly, Secure), not a hardware key. Someone who
  controls that computer can approve. This is the same trust Google's prompt relies on.

**The one-time setup that cannot be avoided.** The first trusted device must be set up with a real factor. Without
passkeys and without e-mail codes, that factor is the authenticator app. So every owner and admin adds an authenticator
app once and saves their recovery codes once, the first time they open Admin.

After that, the everyday path for a new device is "approve on your other device". An admin with only one device and no
authenticator app has no other way. The app may sit on the same phone, which CASA accepts and which is still a second
factor (a TOTP secret, not the password). The setup says it in plain words: "Install an authenticator app (Google
Authenticator, Microsoft Authenticator…), scan this, type the 6 numbers, save these recovery codes. You do this once;
after that you approve new devices from one you already use."

The authenticator stays as the fallback. It is needed again only when no trusted device is at hand: all of them were
unused for N days, revoked, or lost. A recovery code works then too.

## The admin interface: inventory (from origin/dev ef78b3074e)

**Endpoints** (`enforceAuth`, server/src/http/route.ts): 194 contract endpoints with auth admin/owner. Counted by path:

- `/api/admin/*` (151): users 11, google-apps 9, google-drive 9, plugins 8, slack 7, credentials 6, access 5,
  engines 5, groups 5, integration-templates 5, budgets 4, connected 4, credential-logins 4, folders 4, restart 4,
  team-icon 4, team-link 4, and 1 to 3 each for: admin-mfa, after-update, audit, backup(s), connection,
  credential-settings, dev-env, diagnostics, export, file-list, file-shares, folder-access, folder-rules, google,
  google-login, handover, integration-requests, integrations, invites, office-update, office-claude-mcp-notice, plan,
  push-gateway, restore, schedule-reviews, service-requests, settings, skill-changes, skill-managers, speech-host,
  speech-key, storage, transfer-ownership, update, usage.
- Outside `/api/admin`: onboarding (welcome 4, files 5, skill-draft 4, profile 3, packs 2, goal 1), room-categories 5,
  skill-shares 3, demo builder 6 (owner, demo only), `POST /api/me/mfa/recovery-codes` (admin-reauth).

**Web surfaces outside `pages/admin/` that call those endpoints** (41 files). Each one gets a decision in step 4: ask
step-up on the action, hide until stepped up, or move to a member-level endpoint.

- Ordinary use:
  - `rooms/PeoplePicker` and `ProjectParticipants` (listGroups)
  - `FolderAccess`, `ProjectForm` (explain access)
  - `viewers/HwpView` (listPlugins)
  - `GuestInvite` (convertGuest, listCredentials)
  - `OfficeUpdateBanner`
  - `store/adminPeople` (users, groups, invites, engines)
  - `pages/Skills` (listSkillChanges)
  - `lib/teamTools` (settings)
- Onboarding (owner first run):
  - `pages/Welcome`, `store/welcome`
  - `onboarding/*`: GoalCard, TeamLinkPanel, SkillShareCard, SkillShareReview, ConnectAi, TeamFilesStep,
    FindWorkFiles, OrganizeFiles, ProfileStep, ToolsStep
  - `skills/PackRows`, `BringSkillsSheet`, `lib/mergeStart`
- Connections:
  - `integrations/*`: DriveShares, DriveConnector, GoogleAppTeam, GoogleAppAdmin, GoogleSignInRow, GoogleTeam,
    IntegrationDialog, TemplatesView, RequestDialog, MemberAsks
- Settings, handover and other:
  - `settings/PhoneGatewayRow`, `settings/TwoStepSignIn`
  - `handover/*`, `store/handover`
  - `lib/teamIconSiteRun`

The list needs one rule: the server refuses with `403 step_up_required`, and the client never opens a step-up dialog
for a background read (only for a click). Reads made while the page loads degrade quietly: no admin cards until stepped
up, and a "Confirm it's you to manage the team" row where a card would be.

**In-process admin power that is not an admin endpoint** (55 server files check `role` owner/admin). Step 1 audits each
and sorts it into one of two kinds:

- (a) **Management**, which needs the step-up of the sign-in that asked. Examples:
  - `routes/chats.ts` project-folder admin actions
  - team-scope connections in `integrations/connections/*`
  - `chat/connect-service.ts` team offers
  - `skills/managers.ts`, `skills/share.ts`
  - `credentials/*`
  - `remote-mcp` group tools: `mcp:admin` is already bound to a verified sign-in (`adminScopeVerified`); it moves to
    step-up.
- (b) **Data reach**, which stays: staff `write` outside the projects zone (`policy/access.ts isStaff`), what Trina AI
  sees for an admin, and the app map view. Recommendation: data reach is not an "administrative interface", so it
  stays without step-up. This is the owner's call (D4). The strict alternative judges an admin without step-up as a
  member everywhere. It is a bigger change (Principals are built from the database in about 47 places, also for AI
  turns with no sign-in), and it would make admins step up for ordinary file work.

**Other ways in:**

- Desktop app: loads the web app, so it gets the same screens; its own UI calls no admin endpoint. Its console MFA
  (`desktop/src/common/create-team.ts mfa*`) is the hosting service's own sign-in, out of scope.
- Phone app: a WebView of the web app (mobile/README.md), so the same screens.
- Chrome side panel: no admin endpoints (`PANEL_ENDPOINTS`).
- MCP connectors: `mcp:admin` as above.
- Realtime hub: admin-only events go only to stepped-up sign-ins (step 2 checks `hub.ts`).

## Scope

In (phase 1):

- `auth/mfa.ts`:
  - `mfaPolicy` reduces to `off` or `step-up`.
  - New `stepUpNeeded(ctx, auth)`: an owner or admin, not `off`, and `sessions.mfa_at` NULL.
  - `mfaRequired` no longer gates sign-in.
  - Pending held sign-ins (`code_due_at`, `limitHeldSignIns`) are no longer made. Rows already held are released.
- `http/route.ts enforceAuth`: admin/owner endpoints need `!stepUpNeeded`; refused with `403` and
  `params.reason: 'step_up_required'` (a new reason, so old apps that show the sign-in code step on `mfa_required`
  are not sent there). The code step endpoints (`startMfaEnrolment`, `confirmMfaEnrolment`, `verifyMfa`) work from any
  sign-in of an owner or admin. Enrolment needs the password again, or a Google check for accounts without a password
  (exists).
- `Me.session`: `stepUp: { enrolled, verified, recoveryLeft, broken? }` for owners and admins. `mfa` and `mfaPolicy`
  stay readable for older apps (D5), with `mfa` absent where nothing is pending.
- Sliding trusted device, owner revoke, revoke on role change, `mfa_at` cleared on revoke.
- Remove: `auth.adminMfa` switch UI and `GET/PUT /api/admin/admin-mfa` (kept answering a fixed
  `{ on: true, forced: true }` for one release, or removed, D5); the `google` level and texts; `GoogleMfaNote`.
- Web:
  - `AdminLayout` gate: no step-up → a "Confirm it's you" screen inside the app shell (not the sign-in page). Enrolled:
    a code or a recovery code. Not enrolled: plain-words setup (why, which apps, QR, code, recovery codes to save), then
    straight to the admin page asked for.
  - Leaving that screen keeps the normal app.
  - The 41 surfaces above as decided.
  - `Auth.tsx` code step only for a temp-password or older flow (or removed).
- Owner recovery: Settings › Security shows recovery codes left. `mycel-ctl mfa-reset --username` and the hosted tenant
  command `mfa-reset` stay. The lost-everything owner page text points to them.
- Kept: #1068 drops; trusted-device binding (139_a); code limits per network
  (docs/decisions/20261203-mfa-code-limits-per-network.md); recovery code hashing.
- Docs: decision file, changes note, `docs/CONNECTIONS.md` (Google paragraph), `docs/features.ts`, `docs/ASKS.md`
  rows, http-api reference, site docs for two-step sign-in.

In (phase 1b, recommended in the same release): approve from a trusted device, in the app, over realtime (section above).
Without it, every new phone or browser needs the authenticator code.

Out (phase 2, the same approval delivered by push):

- What exists today:
  - The gateway (`push-gateway/`, push.trina.app) sends a fixed text per `code` (`src/text.ts`) plus a `path`, with no
    action buttons and no content (App Review 4.5.4).
  - The phone app opens the tapped `path` in its WebView (`mobile/src/push.ts tappedNotificationPath`).
- So the phase 1b approval only gains a delivery path: the push opens the approval page in the app, with no
  notification buttons:
  - The browser shows a 2-digit number.
  - The push says "Confirm a sign-in to Admin". Tapping opens `/approve/<id>` in the app, which shows 3 numbers.
    Picking the right one approves; Deny reports it.
  - It expires in 2 minutes and is single use.
  - Rate-limited, against push fatigue: at most 3 open requests per person per 10 minutes, and denials are audited and
    tell the owner.
- **Binding:** only a phone that is a trusted device (it passed a factor or was approved, phase 1b) may approve. A
  phone signed in with the password alone cannot. So someone with only the password cannot approve from their own
  phone.
- Optional hardening: an app-held key in the Keychain or Keystore, signing the challenge. This is not a passkey: no
  WebAuthn, and nothing the person sees or manages. It needs a native module and store releases, and it follows the
  owner's "no passkeys" only if the owner agrees it is different (D6).
- Needs:
  - a new gateway code (`auth.approve`) with its 6-language text, and a gateway redeploy (needs the owner's OK)
  - a phone app release (key module)
  - server endpoints `POST /api/me/mfa/approvals`, `GET/POST /api/mfa/approvals/:id`
- Phase 1 must leave room for a second factor kind (`user_mfa` keyed by person and kind, D6).

## Steps

1. Inventory: every in-process role check sorted into (a) management or (b) data reach, and every admin realtime event.
   Recorded in this plan (Result) for review.
2. Server: policy, `enforceAuth`, `Me.session.stepUp`, sliding device, revokes, release of held sign-ins on upgrade,
   `MYCEL_ADMIN_MFA` notice, audit rows, the (a) list checks.
3. Shared API contract and docs:api.
4. Web: Admin gate and setup flow, the 41 surfaces, removal of the switch and the Google texts, 6 languages.
5. Docs, decision (`docs/decisions/<date>-admin-step-up-mfa.md`), which supersedes the sign-in-gate parts of:
   - 20261202-casa-admin-mfa-uploads (3.3.1 part)
   - 20261202-admin-mfa-opt-in
   - 20261203-admin-mfa-google
   - 20261204-admin-mfa-team-google-only (its reset-drops part stays)

   Plus `changes/admin-step-up-mfa.md`.
6. Checks and tests (below), then QA on qa.trina.app with test data. Walk every exit (open Admin, leave, come back,
   phone, desktop, lost phone).

## Decisions for the owner

- D1 version: 0.39.0 (minor, recommended) or 0.38.2.
- D2 absolute cap: none (rely on the 30-day session, recommended) or a 30-day cap on device trust. Confirm against the
  CASA text.
- D3 N: 30 days without admin use (recommended) or 14.
- D4 data reach: staff file access and AI stay without step-up (recommended), or admins act as members until step-up.
- D5 old API: keep `GET/PUT /api/admin/admin-mfa` and `Me.session.mfaPolicy` answering for one release (recommended,
  since older phone and desktop apps load the web app from the server and do not call them directly), or remove now.
- D6 phase 2 binding: the phone's trusted-device token alone (recommended, no app release; same trust as phase 1b) or
  also an internal app key (stronger, app releases; not a passkey, but the owner said no passkeys, so ask).
- D7 ship phase 1b (approve from a trusted device) with phase 1 (recommended) or after.

## Risks

- **Migrations:** the highest component-A migration on dev is `139_a_mfa_round2.sql` (all components: 704_g). Phase 1
  needs one additive migration, `140_a`: the `mfa_approvals` table (phase 1b), `sessions.mfa_device`, and maybe
  `mfa_trusted_devices.trusted_at` for D2. Check
  again on dev before adding (`MIGRATIONS_BASE=origin/dev bun run check:migrations`).
- **Enrolment by someone who has only the password:** an admin who has not enrolled can be enrolled by whoever holds
  their password (trust on first use). That is the same as today's `personal` default and better than now, because
  admin power then needs it. Mitigation: the owner and the person get a notice when an authenticator is added (exists),
  and Admin › Members shows who enrolled when.
- **Lockout:** never of the normal app. The owner's last resort is the CLI or the hosted tenant command. A server with
  one owner who lost both factors can still use the app as a member and run `mycel-ctl mfa-reset`.
- **Hosted servers:** `MYCEL_ADMIN_MFA` is not set on hosted servers, so nothing there changes beyond the rule itself.
- **Rollback to 0.36.0.** 0.36.0 has migrations up to 137_a and asks at sign-in where `personal`/`team`/`server` say
  so: an enrolled person is always asked.
  - Every admin who enrolled for step-up is asked for the code at every sign-in, with no trusted devices (138_a is
    newer, so 0.36.0 ignores the table). They can still sign in.
  - The stored `auth.adminMfa` value applies again as 0.36.0 reads it.
  - New columns and the `mfa_approvals` table are ignored (additive).
  - No data is lost; a later upgrade reads the devices again, bound by 139_a.
  - Admins who never enrolled are not asked (0.36.0 `personal`).
  - Say this in the release notes.
- Phone and desktop: no app release in phase 1 (web only). Phase 2 needs both store releases.
- i18n: about 25 new or changed strings × 6 languages, plain words (target users are non-developers).

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run docs:api`.
- Unit (`tests/unit/a-admin-mfa*.test.ts` rewritten):
  - Every admin/owner endpoint refuses without step-up and works after it. This is a table test over the contract, so
    a new admin endpoint is covered without a list.
  - Members and the normal app are unaffected.
  - Enrol from Admin; a recovery code steps up but does not trust the device.
  - Sliding renew and expiry after N days; each revoke (password, reset, role change, sign out all, owner revoke,
    Settings forget).
  - A new device is asked; a held sign-in from before the upgrade is released.
  - `MYCEL_ADMIN_MFA` notice; demo and dev `off`.
  - Approve from a trusted device:
    - the right number approves; the wrong number or Deny refuses and is audited
    - expiry, single use, 3 per 10 minutes
    - a password-only sign-in, a recovery-code step-up, or a revoked or expired device cannot approve
    - an approved device is trusted and slides
    - computer to phone and phone to computer
  - #1068 drops still happen (`c-google-apps-team.test.ts`).
  - The (a) list of in-process actions refuses without step-up; `mcp:admin` grant binding.
- `tests/security`: admin endpoints without step-up are 403 `step_up_required`; no recovery code trusts a device; a
  revoked device's sign-in loses step-up at once.
- Web unit: the Admin gate, background reads without a dialog, setup flow steps.
- Web e2e: owner first run (Welcome to Admin setup), admin with a trusted device (no ask), phone width, two browsers
  where one approves the other.
- QA on qa.trina.app: all of the above by role × 1440/390 × theme, and the desktop app and phone app WebView.

## Result

Filled in at the end.
