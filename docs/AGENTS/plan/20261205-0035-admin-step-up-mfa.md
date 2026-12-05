# Admin step-up: a second factor to open the admin interface, not to sign in

- Date (UTC): 2026-12-05 00:35 (revised 2026-12-05 after the owner approved phase 1)
- Branch: `fix/admin-step-up-mfa`
- Status: draft, phase 1 approved by the owner (2026-12-05); no code yet
- Where: server/src/auth, server/src/http, server/src/integrations/google-drive (broker), shared/src/api,
  shared/src/cloud-protocol (MIT), web; one trina-cloud PR for the control plane. Why: sign-in, the endpoint gate, the
  admin screens and the Google broker live there (see docs/REPOSITORY-RULES.md)
- Version impact: **patch, 0.38.2, shipped as a security fix** (owner, 2026-12-05). Reason: it closes a CASA 3.3.1 gap
  (admin MFA was opt-in). It does bring a visible new step and screens, which docs/RELEASE-CI.md would otherwise call
  minor. The release notes say so under "admin checks".

## Goal

CASA 3.3.1: "administrative interfaces enforce MFA for all administrative accounts". Today the second factor is a
sign-in gate, and it is opt-in. The `personal` default asks nobody who has not enrolled
(docs/decisions/20261202-admin-mfa-opt-in.md). The `google` level asked everyone only while Google data was connected,
and #1068 narrowed it. So most owners and admins never pass a second factor.

Phase 1 rule (owner, 2026-12-05):

1. Owners and admins sign in with a password or Google and use the app as members do. Ordinary use has no second step.
2. Opening the **admin interface** needs a second factor in this sign-in ("step-up"), for every owner and admin, on
   every server, unless a self-hosted operator turned it off where that is allowed (below).
3. After the factor passes, the device stays trusted on a **sliding** window: every admin use renews it, and it ends
   after **30 days without admin use**. There is **no absolute cap** (see "Session length").
4. Factor: the existing authenticator app (TOTP) plus recovery codes. No passkeys (WebAuthn) anywhere, ever. No e-mail
   codes (NIST SP 800-63B: e-mail is not an out-of-band channel).
5. First-time setup is rewritten for non-developers. The person is never locked out of the normal app, and the owner
   can always recover.
6. Kept from #1068: an owner's or admin's password reset or reset link drops the person's own Google tokens
   (`takePersonalGoogle`, audit `user.google_data_dropped`).
7. Admin file access (staff `write` outside the projects zone, what Trina AI sees for an admin) stays without the step
   (owner D4).

Later, not in this plan:

- **Phone-app approval like LINE PC:** the new device shows a code, and the person types it into the signed-in Trina
  phone app, which must itself be a trusted device. Push delivery can come with it. Device-to-device approval and
  number matching are dropped from phase 1.
- **SMS codes:** later, and only with the owner's OK (cost and sender registration).

## What survives of today's levels

| Today | After | Why |
|---|---|---|
| `off` (demo, `MYCEL_DEV_NO_MFA` local dev, unit-test harnesses) | kept: no step-up | no real data; never reachable by a team setting |
| `personal` (asked at sign-in once enrolled) | **removed as a sign-in gate**. The authenticator is used for step-up only | every admin enrols now, so keeping it would ask at sign-in and break rule 1 |
| `team` (`auth.adminMfa` switch, Admin › Sign-in methods) | **removed** from the UI. The stored setting is ignored, not deleted, so a rollback reads it | step-up is always on |
| `google` (Google data / team Google) | **removed**, with `teamGoogleConnected`, `GoogleMfaNote`, the `*Google` texts | step-up applies everywhere |
| `server` (`MYCEL_ADMIN_MFA=required`) | a no-op with a start-up notice: "no longer needed: owners and admins always confirm before Admin" | already the default |
| new: `MYCEL_ADMIN_STEP_UP=off` | the only way to turn step-up off: a self-hosted server without Trina's Google broker | below |
| sign-in "Trust this device for 30 days" | becomes the step-up trusted device (sliding) | same table, same cookie |

**D5, the old API kept for one release** (cheap: no new code paths). This applies to `GET /api/admin/admin-mfa` and
`PUT /api/admin/admin-mfa`:

- `GET` answers `{ on: true, forced: true }`; `PUT` answers the same and changes nothing.
- `Me.session.mfaPolicy` answers `'server'` for owners and admins where step-up is on.
- `Me.session.mfa` keeps its shape and is present only for a sign-in at a code step.

All are marked deprecated in the contract and removed in the release after.

## Self-hosted servers: turning it off (owner, 2026-12-05)

- **On by default everywhere.** Variable: `MYCEL_ADMIN_STEP_UP`, value `off` (spaces and case ignored). Any other
  value, or none, means on. A value other than `off`/`on` gives a start-up warning.
- `off` is honoured only when **both** hold. Otherwise the server logs why and keeps step-up on:
  - (a) the server is not hosted (`system/deployment.ts isHosted` false). Hosted servers are ours, in CASA scope, and
    the control plane never sets the variable;
  - (b) the server does not get Google data through Trina's OAuth client (the hosting service's Google broker,
    `integrations/google-drive/broker.ts`). With `off`, the server:
    - never asks the broker: no `register`, `status`, `start`, `redeem` or `refresh` (`revoke` still goes, so tokens
      can be dropped);
    - shows its Google cards as "Set your company's own Google app to use Google here" (`own-app.ts`, the existing
      path);
    - connections made through the broker turn "Reconnect" and need the own client.
- A server with its own Google client (`client.json`, `MYCEL_GOOGLE_DRIVE_CLIENT_FILE`, or own app) is outside our CASA
  scope, so `off` is allowed there.
- **Sign in with Google** through the hosting service (`google-signin` broker, `CP_GOOGLE_SIGNIN_SELF`) carries
  identity only (openid, email, profile), not Google data. It is not refused with `off`. If the owner wants it refused
  too, it is the same check on its calls (owner question, Q1).
- Admin › Sign-in methods shows a read-only row on such a server: "Two-step confirmation for Admin is turned off by
  this server's operator".

**Where the broker check goes: both sides, in this order.**

1. **Control plane first** (trina-cloud PR; the CP must be deployed before any team server sends the new field).
   - The broker bodies are parsed with exact key lists (`parseDriveBrokerStart`, `…Redeem`, `…Refresh`, `…Status`,
     register in `shared/src/cloud-protocol/drive-broker.ts`, vendored at trina-cloud
     `src/vendor/public/cloud-protocol/drive-broker.ts`). A new key in a body is refused 400 by today's CP.
   - So the protocol (MIT) gains an optional signed body field `adminStepUp: 'on'` on `status`, `start`, `redeem`,
     `refresh` and `register` (not `revoke`). It is inside the body, so it is covered by the Ed25519 signature
     (`driveBrokerSigningString` hashes the body).
   - In `src/drive-broker/broker.ts signed()`, after `callerOfKey`: a call without `adminStepUp: 'on'` is refused with
     a new error code `step_up_required` (403; added to `DRIVE_BROKER_ERRORS` on both sides). `revoke` is exempt.
   - The refusal is behind a CP switch `CP_DRIVE_BROKER_REQUIRE_STEP_UP`:
     - `log` (default at first): count and log callers without it;
     - `on`: refuse.

     The operator moves it to `on` once every served server (hosted teams and registered servers) runs 0.38.2 or
     later. Otherwise older servers lose Google at once.
   - Ops CLI `drive-broker list` shows each server's last seen `adminStepUp`.
2. **Team server** (this repo):
   - `DriveBroker.call` adds `adminStepUp: 'on'` to every call except `revoke`, and only while step-up is on.
   - With `off` it does not call the broker at all (above), so an honest server never sends a false claim.
   - An older CP answering 400 to the field (rollout order broken) shows as "Not available yet". The server retries
     without the field only while the CP is older, judged from that 400 (one retry per call, logged).
3. **Honest limits** (to say in the decision file):
   - The claim is self-attested. A modified self-hosted server can send `adminStepUp: 'on'` with step-up off; there is
     no remote attestation of code we do not run.
   - The protection is: our code never lies; the claim is signed and logged per server key; self-registration stays
     behind `CP_DRIVE_BROKER_SELF_REGISTER` (off until the owner opens it); and an operator can disable any server.
   - For hosted servers the CP controls the environment, so the claim is true by construction.

## Trusted device and step-up mechanics

- Reuses `mfa_trusted_devices` (138_a, 139_a): `token_hash`, `bound` (person, password hash, authenticator),
  `expires_at`, `last_used_at`, and the `__Host-mfa_device` cookie (HttpOnly, Secure, SameSite=Lax;
  `mycel-dev-mfa_device` on plain-http dev). The desktop app keeps it in the team's partition and the phone app in its
  WebView cookie store; both work today.
- A step-up with an authenticator code trusts the device by default. "This is a shared computer" leaves it untrusted;
  the phone and desktop apps never show that choice. A **recovery code steps up this sign-in only** and never trusts
  the device.
- **Sliding:** each admin request from a sign-in that was stepped up renews the device it carries:
  - `expires_at = now + 30 days`, `last_used_at = now`;
  - written at most once an hour per device;
  - the device is found from the request's cookie, so no new session column is needed. A sign-in stepped up by a code
    on a device that was not trusted renews nothing.
- **A new sign-in** on a trusted device is stepped up when it first opens Admin, not at sign-in: the cookie is checked
  then, `sessions.mfa_at` is set, and `auth.mfa_trusted_device_used` is audited.
- **Revoked on:**
  - password change or reset (`bound`, exists)
  - authenticator reset, or a new enrolment (`bound`, exists)
  - any role change (exists for "to member"; widened to every change)
  - disabled or deleted (exists)
  - "Sign out of all devices" (`endUserSessions`, exists)
  - the person's own "Forget trusted devices" in Settings › Security (exists)
  - **new:** the owner's revoke in Admin › Members › person › "Sign out of Admin on all devices", audited
    `auth.mfa_trusted_devices_revoked`

  Every revoke also sets `sessions.mfa_at = NULL` on that person's sign-ins, so an open sign-in loses Admin at once,
  and admin-only realtime subscriptions of those sign-ins close.
- A new device or browser has no cookie, so it is asked.
- Held sign-ins (`code_due_at`, `limitHeldSignIns`, the sign-in code step) are no longer made. Rows held at upgrade are
  released (`code_due_at = NULL`).

## Session length: deliberately no absolute cap

CASA v2.1.1 has no session-length requirement (checked by the owner against the CASA v2.1.1 spec). NIST SP 800-63B
(rev 4) and OWASP ASVS 5.0 recommend periodic re-authentication even while a session is used. The owner chose not to
add that cap: CASA does not test it, and a sliding trust that ends after 30 days unused is what people expect from
Google.

Unchanged: a sign-in itself still ends 30 days after it was made (`SESSION_TTL_MS`, absolute), so the password or
Google is proved again at least every 30 days. Only the device trust for Admin slides. The decision file states this
as a deliberate choice, with the references.

## The admin interface: what the step guards

**Endpoints** (`enforceAuth`, server/src/http/route.ts): every contract endpoint with auth `admin`, `admin-reauth`,
`owner` or `owner-reauth`, 194 on dev `ef78b3074e`. One rule, no per-endpoint exceptions. The refusal is
`403 forbidden`, `params.reason: 'step_up_required'`; it is a new reason, so older apps never send people to the
sign-in code step. Counted by path:

- `/api/admin/*` (151): users 11, google-apps 9, google-drive 9, plugins 8, slack 7, credentials 6, access 5,
  engines 5, groups 5, integration-templates 5, budgets 4, connected 4, credential-logins 4, folders 4, restart 4,
  team-icon 4, team-link 4, and 1 to 3 each for: admin-mfa, after-update, audit, backup(s), connection,
  credential-settings, dev-env, diagnostics, export, file-list, file-shares, folder-access, folder-rules, google,
  google-login, handover, integration-requests, integrations, invites, office-update, office-claude-mcp-notice, plan,
  push-gateway, restore, schedule-reviews, service-requests, settings, skill-changes, skill-managers, speech-host,
  speech-key, storage, transfer-ownership, update, usage.
- Outside `/api/admin` (43):
  - onboarding: welcome 4, files 5, skill-draft 4, profile 3, packs 2, goal 1
  - room-categories 5
  - skill-shares 3
  - demo builder 6 (owner, demo only, where step-up is `off` anyway)
  - `POST /api/me/mfa/recovery-codes`

**Not gated:** the step-up endpoints themselves (`startMfaEnrolment`, `confirmMfaEnrolment`, `verifyMfa`,
recovery-code use), `/api/me`, logout, Settings › Security (forget devices), and every member-level endpoint.

**Web surfaces outside `pages/admin/` that call those endpoints** (41 files; each gets a decision in step 4).
The rule for all of them: the server answers `step_up_required`, and the client opens the step-up screen only for a
click, never for a background read. Reads made while a page loads degrade quietly:

- Ordinary use: no admin cards or extras until stepped up.
  - `rooms/PeoplePicker`, `ProjectParticipants` (listGroups)
  - `FolderAccess`, `ProjectForm` (explain access)
  - `viewers/HwpView` (listPlugins)
  - `GuestInvite`
  - `OfficeUpdateBanner`
  - `store/adminPeople`
  - `pages/Skills` (listSkillChanges)
  - `lib/teamTools`
  - Where a member-level endpoint exists, use it (step 4 checks each).
- Owner first run (`pages/Welcome`, `store/welcome`, `onboarding/*`, `skills/PackRows`, `BringSkillsSheet`,
  `lib/mergeStart`): the welcome flow asks for the setup as its first admin step ("Protect your team's settings").
- Connections (`integrations/*` team dialogs, `MemberAsks`, `RequestDialog`), `settings/PhoneGatewayRow`,
  `handover/*`, `lib/teamIconSiteRun`: the step-up screen on the click.

**In-process admin actions that are not admin endpoints** (55 server files check `role` owner/admin). Step 1 sorts
each into one of two kinds:

- (a) **Management**, which needs the step-up of the sign-in that asked. Examples:
  - `routes/chats.ts` project-folder admin actions
  - team-scope connections (`integrations/connections/*`, `chat/connect-service.ts` team offers)
  - `skills/managers.ts`, `skills/share.ts`
  - `credentials/*`
  - `remote-mcp` group tools: the `mcp:admin` grant is already bound to a verified sign-in (`adminScopeVerified`);
    it moves to step-up.
- (b) **Data reach**, which stays without the step (owner D4): `policy/access.ts isStaff`, the AI's view, the app map.

**Other ways in:**

- Desktop app: loads the web app, so it gets the same screens. Its own console MFA (`desktop/src/common/create-team.ts`)
  is the hosting service's own sign-in, out of scope.
- Phone app: a WebView of the web app, so the same screens.
- Chrome side panel: no admin endpoints (`PANEL_ENDPOINTS`).
- Realtime: admin-only events go only to stepped-up sign-ins (step 2 checks `realtime/hub.ts`).

## First-time setup for non-developers (all six languages)

The first time an owner or admin opens anything in Admin without an authenticator, Admin opens on one setup screen
inside the app shell, not the sign-in page. "Back to the app" is always there, and the normal app keeps working.

1. **Why, in one line:** "Team settings can change everyone's access, so we check it's really you. You set this up
   once."
2. **Get the app:**
   - Pictures of two app icons, Google Authenticator and Microsoft Authenticator. Store buttons go to the App Store or
     Google Play: on a phone, the store for that phone; on a computer, both, with a QR code each.
   - "Already have one (1Password, Authy…)? Use it."
3. **Add Trina to the app:**
   - A computer shows a big QR code with pictures of the phone app's "+" and "Scan a QR code" buttons.
   - A phone (the one-device case) shows a button "Add to authenticator app" (an `otpauth://` link) and a "Copy setup
     key" fallback with a picture of where to paste it. Step 4 checks that the phone app's WebView opens `otpauth:`
     links in the outside app; if not, it uses copy-and-paste.
4. **Type the 6 numbers** the app shows, with a picture of what to look for ("the 6 numbers under Trina"). One box with
   a numeric keyboard, pasting allowed, and a gentle hint if the code has just changed.
5. **Save your recovery codes:**
   - "If you lose your phone, these let you in. Each works once."
   - Download, print or copy, plus a tick "I saved them" before Continue.
6. **Done:** the admin page asked for opens. "This device is remembered. You'll only be asked again on a new device,
   or after 30 days without opening Admin here."

Enrolment needs the password again, or a Google check for accounts without one (exists). Owners get a notice when an
authenticator is added (exists, `notifySignInChange`).

**Recovery:**

- Recovery codes are the first way back.
- An owner can reset an admin's authenticator in Admin › Members (itself a stepped-up action).
- Owner's last resort: `mycel-ctl mfa-reset --username` on the server, or the hosting service's tenant command
  `mfa-reset` for hosted teams.
- The "I can't use my authenticator" link explains these in plain words.

Wording follows docs: plain words, no "TOTP", "MFA" or "2FA" on screens; "two-step confirmation" and "authenticator
app" (en.ts is the source; ko, ja, es, id, zh follow).

## Hosted servers this affects, and what each admin sees

Versions and settings are from our notes; they are checked live, read-only, before release (step 6). No server is
touched by this plan.

| Server | Notes | When it gets 0.38.2 |
|---|---|---|
| potenlab.trina.app (Lightsail) | pinned at 0.36.0 with auto-update **off** since 12-04 (rolled back from 0.37.1 over forced admin MFA) | only when the owner says so: this change is the fix for that rollback |
| jdr.trina.app (Lightsail) | auto-update on | on its next update check after the release |
| sincere.trina.app (Lightsail, Singapore) | auto-update on | on its next update check |
| t-* hosted team VMs (EC2; 27 made, about 5 live; trial teams are internal) | follow the hosted rollout | with the hosted rollout |
| qa.trina.app | every dev build | at merge (QA first) |

What an owner or admin sees on first opening Admin after the update (the same on every server):

- **Never set up an authenticator** (most admins; 0.36.0 never asked): the setup screen above. It takes a few minutes,
  once. The normal app works before, during and after.
- **Set one up under 0.37.x** (teams that updated then): one code, on each device not already trusted. A device they
  trusted under 0.37.x within its 30 days (rows bound by 139_a) is not asked, and from now on it slides.
- **Lost the phone since:** recovery code, or the owner's reset, or `mycel-ctl mfa-reset`.
- **Members:** nothing changes.
- **Signing in:** no code step any more for anyone (a 0.37.x admin who was asked at every sign-in no longer is).

The release notes name the first-time setup and link the help page.

## Scope

In (phase 1, 0.38.2):

- `auth/mfa.ts`:
  - `mfaPolicy` becomes `off` or `step-up` (with the D5 answer mapping).
  - `stepUpNeeded(ctx, auth)`: an owner or admin, not `off`, `sessions.mfa_at` NULL, no valid device cookie.
  - `mfaRequired` no longer gates sign-in; release held sign-ins.
  - `MYCEL_ADMIN_STEP_UP` with its two conditions, and the `MYCEL_ADMIN_MFA` notice.
- `http/route.ts enforceAuth`: the endpoint rule, `step_up_required`; device renew on admin requests.
- `Me.session.stepUp: { needed, enrolled, recoveryLeft, broken?, off? }` for owners and admins, plus the D5
  deprecated fields.
- Revokes (the owner's revoke is new; role change widened); `mfa_at` cleared on revoke.
- Broker: the `adminStepUp` field, no broker with `off`, the protocol file (MIT) and its vectors.
- The (a) list of in-process admin actions; realtime admin events.
- Removals:
  - the team switch UI
  - the `google` level, `teamGoogleConnected`, `GoogleMfaNote` and its test
  - the `*Google` texts in 6 languages
  - the sign-in code step in `Auth.tsx` (kept only where a temp-password flow needs it, or removed)
- Web:
  - the Admin gate and setup flow above (pictures: `web/public` illustrations, no third-party images)
  - the 41 surfaces
  - Settings › Security text
  - Admin › Members owner revoke
- Kept: #1068 drops, trusted-device binding (139_a), the code limits per network, recovery-code hashing.
- Docs:
  - decision file
  - `changes/admin-step-up-mfa.md`
  - `docs/CONNECTIONS.md` (the Google paragraph goes)
  - `docs/GOOGLE-DRIVE.md` and `docs/GOOGLE-APPS.md` (broker needs step-up on)
  - `docs/features.ts`, `docs/ASKS.md`, http-api reference
  - site docs for the two-step confirmation and `MYCEL_ADMIN_STEP_UP`

trina-cloud PR (separate, deployed first): the optional `adminStepUp` field accepted, `step_up_required`, and
`CP_DRIVE_BROKER_REQUIRE_STEP_UP` (`log`, then `on`), ops CLI column, its tests.

Out: phone-app approval like LINE PC, push approval, SMS codes, a per-person "also ask at sign-in", passkeys (never).

## Steps

1. Inventory: the 55 role-check files sorted into (a) or (b), and admin realtime events. Recorded under Result for
   review.
2. Server: policy, `enforceAuth`, `Me`, sliding renew, revokes, release of held sign-ins, `MYCEL_ADMIN_STEP_UP`,
   audit rows, the (a) checks, realtime.
3. Broker: protocol field and error code (shared, MIT), `DriveBroker.call`, no broker with `off`; trina-cloud PR.
4. Web: Admin gate, setup flow with pictures in 6 languages, the 41 surfaces, removals, Members revoke.
5. Docs and the decision `docs/decisions/<date>-admin-step-up-mfa.md`. It supersedes the sign-in-gate parts of
   20261202-casa-admin-mfa-uploads (3.3.1), 20261202-admin-mfa-opt-in, 20261203-admin-mfa-google and
   20261204-admin-mfa-team-google-only (its reset-drops part stays); their Status lines change. It records, truthfully:
   - the step-up rule
   - no absolute cap, as a deliberate choice: CASA v2.1.1 has no session-length requirement; NIST 800-63B rev 4 and
     ASVS 5.0 recommend one; the 30-day absolute sign-in stays
   - the `MYCEL_ADMIN_STEP_UP=off` conditions and why (own Google client = outside our CASA scope)
   - the broker check on both sides and its self-attested limit
   - hosted servers never off

   Also `changes/admin-step-up-mfa.md`: "Owners and admins now confirm with an authenticator app when they open
   Admin, once per device (remembered while used); signing in no longer asks for a code."
6. Checks, tests, QA on qa.trina.app with test data; read-only version check of the hosted servers in the table.
7. Rollout order: trina-cloud PR deployed (`log`) → this PR in a dev batch → release 0.38.2 → every served server on
   it → `CP_DRIVE_BROKER_REQUIRE_STEP_UP=on`.

## Owner questions left

- Q1: refuse Sign in with Google through the hosting service when step-up is off too (identity only; recommended no).
- Q2: potenlab.trina.app: update it to 0.38.2 when released (recommended: yes, it is the fix for its 0.36.0 pin).

## Risks

- **Migrations:** none planned. The device is found by its cookie, revokes clear `sessions.mfa_at`, and
  `mfa_trusted_devices` already has `expires_at` and `last_used_at`. If one is needed after all, the highest
  component-A number on dev is `139_a_mfa_round2.sql` (all components: 704_g), so `140_a`; check with
  `MIGRATIONS_BASE=origin/dev bun run check:migrations`.
- **Enrolment by whoever holds the password** (trust on first use): an admin who never enrolled can be enrolled by
  someone with their password. Mitigation:
  - owners are told when an authenticator is added;
  - Admin › Members shows who enrolled when;
  - the owner's reset and revoke.

  This is the same as before, and admin power now needs the factor.
- **Lockout:** never of the normal app; Admin always has "Back to the app". Owners recover with recovery codes, then
  the CLI or the tenant command.
- **Broker rollout:** a CP set to `on` before every served server runs 0.38.2 cuts Google off for older ones; hence
  `log` first. A team server talking to an older CP must not lose Google; hence the one retry without the field.
- **Self-attested claim:** a modified self-hosted server can lie; see "Honest limits".
- **Rollback to 0.36.0.** 0.36.0 has migrations up to 137_a and asks at sign-in where `personal`/`team`/`server` say
  so; an enrolled person is always asked.
  - Admins who enrolled for step-up are asked for the code at every sign-in, with no trusted devices (0.36.0 ignores
    138_a and 139_a). They can still sign in.
  - Admins who never enrolled are not asked.
  - The stored `auth.adminMfa` applies again.
  - `MYCEL_ADMIN_STEP_UP` is ignored.
  - No data is lost; an update later reads the devices again.
  - Broker: 0.36.0 sends no `adminStepUp`, so once the CP is `on`, a rolled-back server loses Google through the
    broker. Say so in the notes; an operator can set the CP per server or keep `log` while a rollback lasts.
- Phone and desktop: no app release (web only).
- i18n: about 30 new or changed strings × 6 languages, plain words; pictures carry no text, so they need no
  translation.

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run docs:api`.
- Unit (`tests/unit/a-admin-mfa*.test.ts` rewritten):
  - Contract table test: every admin/owner endpoint refuses without step-up and works after it, so a new admin
    endpoint is covered without a list. Members and the normal app are unaffected; signing in asks no code.
  - Enrol from Admin; a recovery code steps up but does not trust the device; a trusted device steps up a new sign-in
    at its first admin request.
  - Sliding renew (hourly write), expiry after 30 days unused, renewed use past 30 days total still trusted.
  - Each revoke: password, reset, authenticator reset, role change both ways, sign out all, owner revoke, person's
    forget. An open sign-in loses Admin at once; a new device is asked.
  - Held sign-ins released at upgrade.
  - `MYCEL_ADMIN_STEP_UP=off` honoured on a self-hosted server with its own Google client; refused on a hosted one;
    refused while the broker serves Google (and then no broker calls are made).
  - `MYCEL_ADMIN_MFA` notice; demo and dev `off`.
  - D5 deprecated answers; #1068 drops still happen (`c-google-apps-team.test.ts`).
  - The (a) list refuses without step-up; the `mcp:admin` grant binding.
- Broker (`tests/unit/c-drive-broker.test.ts`, protocol vectors): `adminStepUp` signed into every call but `revoke`;
  none with `off`; one retry without it on an older CP's 400. trina-cloud: `log` counts, `on` refuses with
  `step_up_required`, `revoke` exempt, hosted and registered callers alike.
- `tests/security`: admin endpoints without step-up are 403 `step_up_required`; a recovery code never trusts a device;
  a revoked device's sign-in loses Admin at once; `off` cannot be set by any request or team setting.
- Web unit: the Admin gate; background reads open no dialog; setup steps; one-device phone path.
- Web e2e: owner first run (Welcome to setup), admin on a trusted device (no ask), phone width, lost-phone recovery
  code.
- QA on qa.trina.app: by role × 1440/390 × theme, the desktop app and the phone app WebView, every exit walked.

## Result

Filled in at the end.
