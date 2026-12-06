# Admin step-up: a second factor to open the admin interface, not to sign in

- Date (UTC): 2026-12-05 00:35 (revised the same day; this version is the scope the owner approved)
- Branch: `fix/admin-step-up-mfa`
- Status: done (phase 1 built; phase 1b SMS is design only)
- Where:
  - this repo: server/src/auth, server/src/http, server/src/auth/google-login*.ts, shared/src/api, web
  - phase 1b only: shared/src/cloud-protocol (MIT) and a trina-cloud PR

  Why: sign-in, the endpoint gate, Google sign-in and the admin screens live there (see docs/REPOSITORY-RULES.md).
- Version impact: **minor, 0.39.0** (owner). Reason: a new step and a new Settings page are visible, and the team
  switch "Require two-step sign-in" goes. Released after 0.38.x.
- Supersedes: PR #1084 (closed; "a team Google Workspace connection forces sign-in MFA").

## Goal

CASA 3.3.1: "administrative interfaces enforce MFA for all administrative accounts". Today the second factor is a
sign-in gate, opt-in by default. The rule (owner, 2026-12-05):

1. Owners and admins sign in with a password or Google and use the app as members do: **no second step for ordinary
   use**. Members are never asked.
2. Opening the **administrative interface** needs a second factor in that sign-in ("step-up"), for every owner and
   admin. This applies on every server we host, and on self-hosted servers unless their operator turned it off where
   allowed (below).
3. After a factor passes, the device stays trusted on a sliding window: every admin use renews it, and it ends after
   **30 days unused**. There is no absolute cap.
4. Factors, chosen and managed by the person in **Settings › Two-step verification** (like Google's 2-Step
   Verification page: several methods, one default):
   - (a) Google sign-in that Google itself verified with 2-Step Verification (automatic, no prompt);
   - (b) an SMS code (phase 1b);
   - (c) an authenticator app plus recovery codes.

   No e-mail codes, and no passkeys, ever.
5. Never locked out of the normal app; the owner can always recover.
6. Kept from #1068: an owner's or admin's password reset or reset link drops the person's own Google tokens.

**"Administrative interface" means management** (review 3): changing who is in the team and what they may do,
connections, credentials, settings, billing, updates, backups, plugins, audit. It does not mean data reach. An admin's
read/write of team files outside the projects zone (`policy/access.ts isStaff`) and what Trina AI sees for an admin
stay as they are, without the step (owner D4).

## What survives of today's levels

| Today | After |
|---|---|
| `off` (demo, `MYCEL_DEV_NO_MFA` local dev, unit-test harnesses) | kept: no step-up |
| `personal`, `team` (`auth.adminMfa`), `google`, `server` (`MYCEL_ADMIN_MFA=required`) as sign-in gates | removed. Nobody is asked at sign-in. `auth.adminMfa` is ignored (kept in the database for a rollback). `MYCEL_ADMIN_MFA` is a no-op with a start-up notice |
| `GET`/`PUT /api/admin/admin-mfa`, `Me.session.mfaPolicy`, `Me.session.mfa` | kept answering for one release, marked deprecated: `{ on: true, forced: true }`, `'server'`, `mfa` only for a step-up in progress. Removed in the release after |
| sign-in "Trust this device for 30 days" | becomes the step-up trusted device (sliding) |

## Self-hosted off switch

- `MYCEL_ADMIN_STEP_UP=off` (spaces and case ignored; anything else, or nothing, means on).
- It is honoured only when the server uses **no Trina broker of any kind**:
  - not hosted (`isHosted`);
  - no Drive/Google apps broker: neither `MYCEL_GOOGLE_DRIVE_BROKER_URL` nor the edition's implicit self-install
    default (`selfInstalledDefault`, skipped when `off` is honoured);
  - no Google sign-in broker (`googleSigninBrokerOf`);
  - no Slack broker (`slackBrokerFor`: `MYCEL_SLACK_BROKER_URL`, or the Drive variable).

  Otherwise `off` is ignored and logged, both at start-up and on the Admin › Sign-in methods row.
- It is one function, `stepUpOffAllowed(ctx)`; no request or team setting changes it.
- We give self-hosted servers nothing: no broker, relay or SMS. A self-hosted server uses its own Google client
  (outside our CASA scope), and its people use factors (a) or (c).

## Trusted device (review 2)

- Reuses `mfa_trusted_devices` (138_a, 139_a: `token_hash`, `bound` to person, password hash and authenticator,
  `expires_at`, `last_used_at`) and the `__Host-mfa_device` cookie (HttpOnly, Secure, SameSite=Lax;
  `mycel-dev-mfa_device` on plain-http dev). It works in the desktop app's partition and the phone app's WebView today.
- **Made by:** a step-up with Google 2-Step (a), SMS (b) or the authenticator (c). A recovery code steps up that
  sign-in only.
- **Sliding:** an admin request from a stepped-up sign-in that carries the device cookie sets
  `expires_at = now + 30 days` and `last_used_at = now`. It is written at most once an hour per device, **and the
  cookie is re-issued with `Max-Age` 30 days on the same write**, so the browser's copy slides with the server's.
- A new sign-in carrying a live cookie is stepped up at its first admin request (audited
  `auth.mfa_trusted_device_used`).
- **Revoked on:**
  - password change or reset; authenticator reset or new enrolment (`bound`);
  - any role change; disabled or deleted;
  - "Sign out of all devices";
  - the person's "Forget trusted devices";
  - **new:** the owner's "Sign out of Admin on all devices" in Admin › Members › person.

  Each revoke also clears `sessions.mfa_at` of that person's sign-ins (they lose Admin at once) and closes their
  admin-only realtime subscriptions.
- **No absolute cap**, a deliberate choice written in the decision:
  - CASA v2.1.1 has no session-length requirement; NIST SP 800-63B rev 4 and OWASP ASVS 5.0 recommend periodic
    re-authentication, and CASA does not test it.
  - A sign-in still ends 30 days after it was made (`SESSION_TTL_MS`, absolute), so the password or Google is proved
    again at least monthly.

## The step-up

- **Server:**
  - `stepUpNeeded(ctx, auth)`: an owner or admin, not `off`, `sessions.mfa_at` NULL, and no live device cookie.
  - `http/route.ts enforceAuth` refuses admin-interface endpoints with `403 forbidden`, `params.reason:
    'step_up_required'`. It is a new reason, so older apps never send people to a sign-in code step.
  - Held sign-ins (`code_due_at`, `limitHeldSignIns`) are no longer made; rows held at upgrade are released.
- **Which endpoints** (review 7): every contract endpoint with auth `admin`, `admin-reauth`, `owner` or
  `owner-reauth` is an admin-interface endpoint (194 on dev). The exception is **first-run setup**: the Welcome and
  onboarding screens never ask; the step comes only when opening Admin.
  - `/api/onboarding/*` (welcome 4, files 5, skill-draft 4, profile 3, packs 2, goal 1) gets the contract flag
    `area: 'setup'`, checked by role only.
  - The `/api/admin/*` endpoints Welcome calls today are split. A setup endpoint answers only what the screen needs:
    - team link get and create (`getTeamLink`, `createTeamLink`);
    - settings read for the team name, icon and tools (`settings`, `updateSettings` for those fields only);
    - connector status reads (`driveAdminStatus`, `googleAppsAdminStatus`, `listTeamIntegrations`);
    - `createTeamIntegration` from the tools step;
    - `welcomeBrand`, `deleteTeamIcon`.
  - The full admin endpoints stay gated.
  - A contract test lists every `area: 'setup'` endpoint, so a new one is a reviewed choice.
- **Wrong codes** (review 5) lock only the step-up, never the sign-in:
  - after `MFA_SESSION_TRIES` wrong codes in a sign-in, its step-up is locked for 15 minutes (`sessions.step_up_locked_until`);
  - the person keeps using the app, and the owners are told (exists);
  - per-network limits (`mfa_code_nets`) stay as they are.
  - Today's "the sign-in ends" rule goes, because ending the sign-in signed the person out of ordinary use.
- **In-process admin actions** (review 1): 55 server files check `role` owner/admin. Step 1 sorts each one:
  - **Management** done by Trina AI or a scheduled task: refused unless **the requesting sign-in** is stepped up.
    - A chat turn records the session that started it, and a scheduled run records its creator's session at
      scheduling. If that sign-in has ended, the action is refused and the chat says "Open Admin to confirm it's you".
    - Examples: team-scope connections, credentials, skill managers and shares, project-folder admin actions,
      group tools.
  - **Data reach:** unchanged (D4).
- **MCP admin scope** (review 6):
  - `mcp:admin` is granted only from a stepped-up sign-in. `adminScopeVerified` moves to step-up and keeps the grant's
    own record of the approving session.
  - A grant approved without step-up loses its group tools at the next call (exists).
  - A revoke of the approving device or sign-in drops `mcp:admin` from the grants it approved.
- **Web surfaces outside Admin** that read admin endpoints (41 files: people picker, project participants, folder
  access explain, HWP viewer, guest invite, office update banner, adminPeople store, Skills, team tools):
  - background reads never open the step-up screen; they show no admin extras until stepped up, or use a member-level
    endpoint (step 4 decides each);
  - a click on an admin action opens it.

## Factors

### (a) Google sign-in with Google's own 2-Step Verification (automatic)

- Every Google sign-in, re-check and the new "Confirm with Google" adds
  `claims={"id_token":{"amr":{"essential":true},"auth_time":{"essential":true}}}`. That is `freshSignIn` today plus
  `amr`; the claim requests are merged.
- `googleClaims` and `verifyGoogleIdToken` parse `amr`, a list of short strings with a length cap.
- **Counts as a step-up** only when `amr` contains `mfa`, `hwk` or `swk`, and the Google account is the one linked to
  this person (`login_identities`). Then the sign-in is stepped up and the device is trusted (sliding).
- `amr` absent, or without those values: never treated as MFA; the step-up screen offers the other methods.
- **Both paths:**
  - A server's own Google client: the server builds the URL.
  - The hosting service's Google client (broker): the team server already appends `freshSignIn` to the broker's
    checked URL (`google-login.ts`). It appends `claims` the same way, and the CP hands back Google's raw id_token
    unchanged, so **no CP change**.
- **An admin who signs in with a password but has a Google login linked:** the step-up screen offers "Confirm with
  Google". That is a re-check flow (`intent 'reauth'`, `max_age=0` + `auth_time`, exists) for the linked account. It
  steps up only when `amr` says MFA. Google cannot be made to ask for the second step, so the screen says what to do
  if it does not count: "Turn on 2-Step Verification in your Google account, or use another method".
- **Ops step (owner, Google console; not done by this PR):** in Google Auth Platform › Settings › Advanced of each
  client we run (the hosting service's sign-in client), turn on "Authentication strength claims" and "Session age
  claims". Until then `amr` never comes and (a) never counts; nothing breaks.
- **Before ship:** a real-account test on qa.trina.app and through the broker, with three Google accounts:
  2-Step on (expect `mfa`), 2-Step off (expect no step-up), and a security key (expect `hwk`). The `amr` values are
  recorded as CASA evidence.

### (b) SMS code (phase 1b: when the owner picks a provider and OKs the cost)

- A provider interface: `SmsSender.send(to, text)`. The provider is chosen later; nothing here names one.
- **Hosted servers only.** They send through the hosting service: the server calls a CP endpoint signed with its
  team key, and **the provider key lives only on the CP**, so no team server holds it. Self-hosted servers have no
  SMS.
- **Enrolment:** the number in E.164, the password again (or a Google check), then a code to that number, which
  confirms it. One number per person; changing it re-verifies and is audited, and owners are told.
- **Code:** 6 digits, valid 10 minutes, single use, hashed at rest (`mfa_sms_codes`: person, hash, expires, used).
  Sending is limited to 1 a minute and 5 an hour per person, and 10 a day per number. Wrong codes count like the
  authenticator's.
- **NIST notice** (SMS is a restricted authenticator, SP 800-63B 5.1.3.3): the methods page and enrolment say "Text
  messages can be intercepted. An authenticator app or Google 2-Step Verification is safer." The other methods are
  offered first.
- **CP endpoint sketch** (trina-cloud):
  - `POST /api/sms/v1/send`, signed like the Drive broker with its own signing-string prefix.
  - Body: `{ v: 1, to, code, locale, purpose: 'enrol' | 'step_up' }`.
  - The CP checks that the key is a hosted tenant's, checks `to` (E.164, allowed countries list), and applies limits
    per tenant (100 a day), per number (10 a day) and per key per minute.
  - It renders a fixed text per locale ("Your Trina AX code is 123456. It expires in 10 minutes.") and sends through
    the provider.
  - It logs tenant, number hash, status and cost, never the code. It answers `{ ok: true }`, or `rate_limited`,
    `not_hosted`, `refused_number` or `provider_error`.
  - Kill switch `CP_SMS_ENABLED`.
  - The protocol file `shared/src/cloud-protocol/sms.ts` (MIT) is shared by both sides.
- A migration for phase 1b only: `mfa_sms` (person, phone_e164, verified_at), `mfa_sms_codes`.

### (c) Authenticator app and recovery codes (exists)

The enrolment flow is unchanged in substance. Recovery codes are made when the first method is added and are shown
once.

### Settings › Two-step verification (the methods page)

- One list per person (owners and admins only):
  - Google 2-Step: shown when a Google login is linked, with the last time `amr` counted;
  - Text message (phase 1b, hosted only);
  - Authenticator app;
  - Recovery codes (how many are left, "Make new ones").
- Each method has Add or Remove, and one is the **default** (`user_mfa_prefs.default_method`). The step-up screen
  opens on the default, with "Try another way".
- Removing the last non-Google method needs another method to remain. With only Google, the screen says that if
  Google 2-Step is turned off, they will need to add a method.
- Trusted devices are listed below, each with "Forget".
- Migration: `user_mfa_prefs` (person, default_method). It is additive, so `140_a` (the highest component-A number on
  dev is `139_a`). Check with `MIGRATIONS_BASE=origin/dev bun run check:migrations`.

### First-time setup (non-developers, six languages; review 10: no third-party logos)

On the first admin open with no method, Admin shows one screen inside the app (always with "Back to the app"):

1. If they signed in with Google and the sign-in had `amr` MFA: nothing to set up, they are in.
2. Otherwise a choice in plain words:
   - "Use your Google account's 2-Step Verification" (when Google is linked) opens "Confirm with Google";
   - "Use an authenticator app" walks the steps:
     - get an app: "Google Authenticator or Microsoft Authenticator, free in your phone's app store", as words and
       store links, **no logos**;
     - scan the QR code, or on a phone tap "Add to authenticator app" (`otpauth://`), with "copy the key" as fallback;
     - type the 6 numbers;
     - save the recovery codes (download, print or copy, plus "I saved them").
   - phase 1b: "Text message".
3. Done: the page asked for opens. "This device is remembered while you use Admin here."

Illustrations are our own drawings (`web/public`), without text, so they need no translation.

## Lean cuts (review 11)

Removed, with nothing in their place:

- the team switch row "Require two-step sign-in" (Admin › Sign-in methods);
- the `GoogleMfaNote` line in the team Google dialogs;
- the sign-in code step page (`Auth.tsx` mfa route; a temp-password flow keeps only the password change);
- "Trust this device" on the step-up: always trusted, except after a recovery code;
- the Members "has no authenticator" card (`MfaMissing`): nobody is blocked any more;
- the `google` texts in six languages.

Added: one step-up screen, the methods page, and one owner action in Members.

## Hosted servers and what admins see

From our notes; a read-only version check comes before release.

- potenlab.trina.app: pinned at 0.36.0, auto-update off; updates only on the owner's word.
- jdr.trina.app and sincere.trina.app: auto-update on.
- t-* hosted VMs (about 5 live, trial teams internal): with the hosted rollout.
- qa.trina.app: first.

On first opening Admin after 0.39.0:

- signed in with Google with 2-Step on (and the console toggles on): straight in;
- an authenticator set up under 0.37.x: one code per device, or none on a device trusted then;
- neither: the setup screen.

Members see nothing new. Nobody is asked at sign-in.

## Rollback (review 9)

- The upgrade to 0.39.0: a trusted device is now also bound to the linked Google account (its stored binding is a new
  version), so every device trusted under 0.38.x asks for the second factor once more, then is trusted again.
- 0.39.0 → 0.38.x: 0.38.x asks at sign-in where its rules say (enrolled people always; the `google` level). It does not
  recognise the binding of devices trusted under 0.39.0, so those devices ask for the code at the next sign-in there.
- 0.39.0 → 0.36.0: enrolled people are asked at every sign-in with no trusted devices; others are not asked.
  `auth.adminMfa` applies again. New tables and columns are ignored.
- No data is lost either way, and moving forward again reads everything.
- **Rehearsal on qa.trina.app before release:**
  - install 0.39.0;
  - enrol: an authenticator, Google-amr, a trusted device;
  - roll back to 0.38.1, then to 0.36.0, checking sign-in and Admin for an owner, an admin and a member each time;
  - move forward to 0.39.0;
  - the results go in the release notes.

## Phasing

- **Phase 1 (0.39.0):** step-up, sliding trusted device, Google `amr`, authenticator and recovery codes, the methods
  page, the off switch, onboarding split, in-process management checks, MCP scope, lean cuts, migration `140_a`.
- **Phase 1b:** SMS (CP endpoint, provider, `mfa_sms*` migration), when the owner picks a provider and OKs the cost.
- **Later:** phone-app approval like LINE PC (the new device shows a code, typed into the signed-in phone app).

## Steps

1. Inventory: the 55 role-check files sorted into management and data reach, the admin realtime events, the 41 web
   surfaces with a decision each. Recorded under Result for review.
2. Server: policy, `enforceAuth`, `area: 'setup'` and the split endpoints, `Me.session.stepUp`, sliding renew with
   cookie re-issue, revokes, step-up lock, held sign-ins released, off switch, the in-process checks, MCP scope, audit
   rows.
3. Google: `amr` in the claims request and the parser (both paths), step-up on sign-in, "Confirm with Google".
4. Web: step-up screen, methods page, setup flow (six languages, no logos), the 41 surfaces, lean cuts, Members owner
   revoke.
5. Docs: decision `docs/decisions/<date>-admin-step-up-mfa.md`, which supersedes the sign-in-gate parts of
   20261202-casa-admin-mfa-uploads (3.3.1), 20261202-admin-mfa-opt-in, 20261203-admin-mfa-google and
   20261204-admin-mfa-team-google-only. It records the no-cap choice, the off-switch conditions, the `amr` rule and
   its limits. Also `changes/admin-step-up-mfa.md`, `docs/CONNECTIONS.md`, `docs/features.ts`, `docs/ASKS.md`, the
   http-api reference and the site docs.
6. Tests (below), QA on qa.trina.app, the rollback rehearsal, the real-account `amr` test, CASA evidence.

## Tests (review 12)

- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run docs:api`.
- **Contract table test:** every admin/owner endpoint not `area: 'setup'` refuses without step-up and works after it.
  The `area: 'setup'` list is pinned. Members and ordinary endpoints are unaffected, and sign-in asks nothing.
- **Step-up:** by authenticator code; by recovery code (no device trust); by a Google sign-in whose id_token has
  `amr: ['mfa']`, and also `hwk` and `swk`. No step-up from `amr` absent, `['pwd']`, or a Google account not linked to
  the person. "Confirm with Google" works through both the direct and the broker path (fake id_tokens).
- **Trusted device:**
  - sliding renew writes once an hour and re-issues `Max-Age`;
  - expiry after 30 days unused; still trusted after 45 days of steady use;
  - each revoke (password, reset, authenticator, role change both ways, sign out all, owner revoke, forget) ends Admin
    at once;
  - a new device is asked.
- **Wrong codes:** the step-up locks for 15 minutes, the sign-in keeps working, owners are told.
- **In-process:** an AI turn or scheduled run doing a management action is refused without a stepped-up requesting
  sign-in and works with one; data-reach actions are unaffected.
- **MCP:** `mcp:admin` only from a stepped-up sign-in; it drops when the approving device or sign-in is revoked.
- **Off switch:** honoured on a self-hosted server with its own Google client; ignored and logged when hosted, with
  `MYCEL_GOOGLE_DRIVE_BROKER_URL`, with the implicit default, with the Google sign-in broker, or with the Slack broker.
- **D5:** the deprecated answers. **#1068:** drops still happen (`c-google-apps-team.test.ts`).
- **Phase 1b:** SMS enrol and verify, the code's 10 minutes, single use and limits, provider errors, self-hosted has
  none; CP tests for the endpoint.
- `tests/security`: no admin endpoint without step-up; a recovery code never trusts a device; a revoked device loses
  Admin at once; `amr` absence is never MFA; `off` cannot be set by a request.
- Web unit and e2e: step-up screen, methods page (add, remove, default), setup flow on a computer and a phone, Welcome
  without a step, background reads with no dialog, phone width.
- QA on qa.trina.app: every role × 1440/390 × theme, the desktop app and the phone app WebView.

## CASA evidence we will capture

1. The policy code and decision: `auth/mfa.ts`, `http/route.ts enforceAuth`, the decision file (rule, no-cap
   rationale, off-switch conditions).
2. The contract table test output: every admin endpoint, its refusal without step-up (`403 step_up_required`) and
   success after. Also the `area: 'setup'` list with the reason for each.
3. HTTP traces from qa.trina.app (redacted): an owner without step-up calling three admin endpoints (403), then after
   a code (200).
4. Screenshots: the step-up screen (code, Google, recovery), the methods page, the setup flow, and the owner's
   "Sign out of Admin on all devices". Each is in English, at 1440 and 390.
5. Audit log extracts: `auth.mfa_enrolled`, `auth.mfa_verified` (step-up), `auth.mfa_trusted_device_used`,
   `auth.mfa_trusted_devices_revoked`, a failed-code lock.
6. Google `amr` evidence: the Google console screenshot of both Advanced toggles, and decoded (redacted) id_token
   claims for the 2-Step-on, 2-Step-off and security-key accounts, with the step-up outcome of each.
7. The trusted-device policy: 30 days unused, sliding, the revoke list, the cookie flags (a response header capture).
8. Phase 1b: the SMS NIST notice screenshot, and CP config showing the provider key only on the CP.
9. The hosted-server version list at the time of the assessment (every hosted server on 0.39.0 or later).
10. Test run logs: unit, `tests/security`, the web e2e for the step-up.

## Risks

- **Enrolment by whoever holds only the password:**
  - It is trust on first use for an admin with no method yet.
  - With Google `amr`, a person signing in with Google needs Google's own second step instead.
  - Owners are told when a method is added, and the owner can revoke.
- **`amr` depends on Google:** a client without the toggles never sends it; it is never assumed. A real-account test
  comes before ship.
- **Lockout:** never of the normal app. The owner's last resort is a recovery code, then `mycel-ctl mfa-reset` or the
  tenant command `mfa-reset`.
- **The onboarding split is a hand-made list:** pinned by a test, and reviewed in step 1.
- **i18n:** about 45 strings × 6 languages, in plain words.
- **Migrations:** phase 1 `140_a` (`user_mfa_prefs`, `sessions.step_up_locked_until`); phase 1b one more for SMS. All
  additive.

## Review 2 (2026-12-05): changes to everything above

These replace what is written above wherever they differ.

1. **Setup area only before the Welcome is finished.** `area: 'setup'` endpoints skip the step only while the team's
   Welcome is not finished (`onboarding/welcome` state). After it, they need the step like any admin endpoint. Team
   catalog pack installs (`installSkillPack`) are never setup. A test checks that every setup endpoint answers
   `403 step_up_required` after the Welcome is finished.
2. **One helper, `canManage(auth)`:** the role (owner or admin) and a stepped-up sign-in. It is kept apart from
   `isStaff` (data reach). Every in-handler management check uses it: routes/slack.ts, system.ts, chats.ts,
   credentials.ts, files.ts, dev-env.ts and the rest. A unit test fails on a raw `role === 'owner' | 'admin'` check in
   server/src outside an allowlist of data-reach and display uses.
3. **Changing methods needs a step-up with an existing method.** Adding, changing or removing a method requires a
   step-up with a method the person already has. `users.google_mfa_seen_at` (when Google last vouched with `amr`) makes
   a Google-only person "have a method".
   - First enrolment with no method: if Google is linked, Confirm with Google with `amr`;
   - otherwise the password, with a notice to the owners and the person (trust on first use, written in the decision).
4. **`amr` needs `auth_time`.**
   - At sign-in it counts only when `now - auth_time` ≤ 30 days.
   - On Confirm with Google it counts only within `REAUTH_SIGN_IN_MAX_MS`.
   - No `auth_time` is not MFA.
5. **New Google intent `step_up` for Confirm with Google**, for password holders too.
   - It is bound to the sign-in that started it, with `max_age=0` and the `amr` + `auth_time` claims.
   - Its `sub` must match the person's `login_identities` row.
   - It sets `mfa_at` and trusts the device.
   - It works through the server's own client and the hosting service's.
6. **The apps' Google sign-in** (`holdGoogleCode` / redeem): `google_signin_codes` keeps the Google MFA flag and
   `auth_time` (migration 140_a), applied at redeem.
7. **A per-person step-up limit across sign-ins:** 10 wrong codes in 15 minutes lock that person's step-up for 15
   minutes, with an owner notice. The per-sign-in limit stays. A wrong code never ends a sign-in.
8. **Management needs a requesting sign-in:**
   - Scheduled runs never manage, and AI turns with no requesting sign-in never manage.
   - The Chrome panel's and MCP anchors' `mfa_at` are cleared on every revoke and when it expires.
   - Realtime admin events are filtered per event by the current step-up state.
9. **Recovery codes are made at first setup on every path, Google included.**
   - The Google console toggles are a release gate (ops step).
   - The hosted `mfa-reset` identity-check procedure is written as a doc (`docs/MFA-RESET.md`).
10. **CASA:**
    - a drafted 3.3.1 reply, which supersedes item 3 of the earlier comment;
    - the assessor walkthrough: a password test account, the step-up, the forced first enrolment;
    - the device cookie documented under 2.2.1;
    - federated `amr` needs our verified client, and self-hosted clients usually cannot use it.

    All in `docs/CASA-ADMIN-MFA.md`.
11. **SMS stays phase 1b, design only.** Added to the design:
    - a global daily cap, and a lower cap for trial teams;
    - blocked premium prefixes;
    - a line-type lookup (no VoIP or premium numbers);
    - codes from `crypto.randomInt`.
12. **The trusted device renews on any use of the app on that device, not only Admin** (owner).
    - It is renewed on any authenticated request carrying the cookie, at most hourly, with `Max-Age` re-issued.
    - A shared browser keeps one device cookie, so a second person's step-up overwrites the first's (documented).
    - QA checks that the cookie survives an app restart on Android (CookieManager persistence).
    - `off` disables the implicit broker default, which is logged and documented.
13. **`amr` values:** only `mfa` counts. `hwk`/`swk` count only if the real-account test shows `mfa` alongside them;
    until then they do not (decision line).
14. **Migration and rehearsal:**
    - Migration `140_a`: `users.google_mfa_seen_at`, `sessions.step_up_failures`, `sessions.step_up_locked_until`, and
      the Google MFA columns on `google_signin_codes`.
    - The rollback is rehearsed on web, desktop and phone.
    - The review's tests are added.
15. **Lean cuts:**
    - No `user_mfa_prefs` and no default method: the step-up screen opens on the last-used method, or Google when
      linked (kept in the browser).
    - No "last time amr counted" in the UI; `google_mfa_seen_at` stays internal.
    - No owner "Sign out of Admin on all devices": the owner's existing "End sign-ins" in Members also forgets the
      person's trusted devices.
    - The deprecated `GET`/`PUT /api/admin/admin-mfa` go: no native shell reads them (desktop, mobile and the Chrome
      extension were checked).
    - Admins who have not stepped up get member-shaped data from the server on the admin reads that ordinary screens
      make, instead of per-surface UI work.

## Phase 1b: SMS provider and delivery tracking (owner, 2026-12-05; design only)

- **Provider:** AWS End User Messaging SMS, through the hosting service (CP) only; Plivo is the fallback. The team server
  makes the codes (`crypto.randomInt`, 6 digits, 10 minutes, single use, hashed) and the CP only sends them; the
  provider keys live only on the CP.
- **Every send is recorded** on the CP: message id (the provider's), country, status (sent, delivered, failed,
  unknown), provider, time; never the code. The team server keeps its own row per send (person, number hash, message
  id, status) so the step-up screen can say how it went.
- **Delivery events:** the CP consumes AWS's delivery events through an event destination (SNS or Firehose) and maps
  TEXT_DELIVERED to delivered, and TEXT_CARRIER_UNREACHABLE, TEXT_BLOCKED and the other final failures to failed. Some
  countries' carriers (Korea possibly among them) return no receipt: no receipt within N minutes (proposed 5) is
  "unknown", never "failed". The CP tells the team server a send's status on a signed status call.
- **The person's step-up screen:**
  - after 30 seconds: "Didn't get it?" with Resend (rate-limited: 1 a minute, 5 an hour) and the other ways in
    (Confirm with Google, authenticator, recovery code);
  - on a definite failure event: says so plainly ("The text message couldn't be delivered") with the same options;
  - optionally one automatic resend through Plivo when AWS reports a failure (once per code; counted in the caps).
- **Ops alert:** when the failure or unknown rate per country passes a threshold (proposed: 20% failed or 50% unknown over
  the last 50 sends, or an hour), an alert goes through the existing Sentry / ops alert path.
- **Before SMS is turned on:** a real delivery test to SKT, KT and LG U+ numbers (and one each in the other launch
  countries), its result recorded as CASA and ops evidence (docs/CASA-ADMIN-MFA.md).
- **Phone numbers (personal data, Korean PIPA):** collected only from people who choose SMS, verified at enrolment
  with a code; used only for two-step verification, with a consent line on the enrolment screen ("We use this number
  only to send your two-step verification codes"); never shown to anyone else (the person's own settings show the last
  4 digits only; the CP keeps a hash for its caps, never the number after the send); deleted with the method or the
  account. The privacy policy lists the item (purpose, retention, the provider as processor); a draft is prepared with
  the 1b work.
- **SMS pumping protection:** AWS SMS Protect, plus our caps: a global daily cap, a lower cap for trial teams, per
  team (100 a day), per number (10 a day) and per person (1 a minute, 5 an hour); blocked premium prefixes; a line-type
  lookup (no VoIP or premium numbers); an allowed countries list.

## Result

Phase 1 built on `fix/admin-step-up-mfa` (0.39.0), as in "Review 2" plus the owner's later calls:
- Server: the step-up gate in `enforceAuth` (403 `step_up_required`), `stepUp: 'setup'` (only while the Welcome is
  open) and `'member-view'` contract flags, `Me.session.stepUp`, sliding trusted devices renewed by any use
  (`auth/step-up.ts`), revokes that also clear the step-up of sign-ins, Chrome links and MCP anchors, locks that never
  end a sign-in (per sign-in; per person counting only untrusted devices; a recovery code and Confirm with Google still
  work while locked), method changes behind a step-up, Google `amr` + `auth_time` at sign-in, in the apps' Google
  sign-in and in Confirm with Google (both client paths), the off switch, migration `140_a` (with `turns.session_id`).
- In-process management: every principal carries `manage` from one place (`loadPrincipal`, `auth/manage-context.ts`);
  about 25 management sites use `isManager` / `canManage` / `mayManageNow`; AI tool calls read their turn's requesting
  sign-in live; scheduled runs and turns without one never manage; team AI sign-in events (not personal ones) go only
  to stepped-up sockets while they run; owners' and admins' password changes need a stepped-up sign-in.
- Web: the step-up screen in Admin, first-time setup, Settings › Two-step verification, the removals, six languages.
- Docs: decision `20261205-admin-step-up-mfa`, `docs/CASA-ADMIN-MFA.md`, `docs/MFA-RESET.md`, changes note.
- Not built: SMS (phase 1b), room renames and room apps (left as chat moderation, not management).
- Chrome extension bumped to 0.12.10 (dev took 0.12.8 for the profile auto-connect, #1100, and 0.12.9 for the step lines): its zip includes the API contracts, which gained the `stepUp` field.
