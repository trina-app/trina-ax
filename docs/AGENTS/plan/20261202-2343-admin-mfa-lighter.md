# Lighter two-step sign-in for owners and admins: ask only where Google data needs it, only for admin work, trust a device 30 days

- Date (UTC): 2026-12-02 23:43
- Branch: `plan/admin-mfa-lighter` (plan only); build branches `feat/admin-mfa-trusted-device` (part A) and
  `feat/admin-mfa-step-up` (part B)
- Status: draft
- Where: server/src/auth, server/src/http/route.ts, server/src/realtime, server/src/routes, server/src/chrome,
  server/src/connectors/remote-mcp, every server-side role check, web/src, shared/src/api. Why: the owner finds the
  second factor of [20261202-casa-admin-mfa-uploads](../../decisions/20261202-casa-admin-mfa-uploads.md) too heavy (the
  phone app asks for a code at every sign-in) while it must still pass CASA 3.3.1 (see docs/REPOSITORY-RULES.md).
- Version impact: minor. A new team setting and a new "trust this device" choice; owners and admins of most
  self-installed teams no longer get a code step; nothing is removed from the API.

## Goal

Today every owner's and admin's sign-in, on every server, waits at a code step before anything works, chat included
(`sessions.mfa_at`, `http/route.ts` enforceAuth). On the phone app each new sign-in asks again. The owner asked for:

1. the code only where it is needed for Google data, an owner's choice elsewhere (like Slack's "require two-factor");
2. the code only when an owner or admin does admin work, not for chat;
3. a device that entered a code trusted for 30 days.

CASA 3.3.1 (the one control this touches) must stay met. What it asks, from the sources:
- ADA CASA test guide 3.3.1: evidence "that any application exposed administrative interfaces enforce multi-factor
  authentication for all accounts"; verification "Multi-factor authentication shall be enforced for all administrative
  accounts" (ASVS 4.0.3 V4.3.1, CWE-419). It does not say at which moment the factor is asked.
- The tester's request on this assessment (2026-12-02): "Enforce MFA for every administrative account that can access
  the operations console, customer console, or team server administration pages, including password-based operators
  and team owner/admin accounts." The fail named "team owner/admin accounts [that] can access administrative functions
  without MFA".
- ADA scoping: the target is the logical application and the first-party backends it uses, not only the code that
  touches Google data. Google asks for the assessment because restricted-scope data is stored or sent "on servers".

So: every account that can use admin functions on a server that is part of the assessed service needs the factor
before those functions; when it is asked is ours to choose; a server outside the service (a self-installed server that
never uses the service's Google app) is the customer's own.

## Scope

In, part A (ship first, small):
1. **Where it is required** (`mfaPolicy(ctx)` in auth/mfa.ts, replaces the role-only `mfaRequired`):
   - `required` on a hosted server (`isHosted(ctx.config)`), whatever it has connected: these servers are the service
     TAC assessed, any member can connect Gmail or Drive through the service's Google app at any moment (members'
     Drive switch is on by default), and an admin left without a factor before that could already change where data
     goes later (AI provider, connectors, skills).
   - `required` on any server whose Google setup goes through the service's Google app (`setupOf(ctx, app).mode ===
     'broker'` for Drive or any Google app; the hosted console answers "served"), or that still holds a connection made
     through it (`drive_connections` / `integrations.google_app` rows with a `broker:` config key). Sticky while such a
     connection exists.
   - otherwise (a self-installed or office server with its own Google client or no Google at all) `team`: off by
     default; the owner turns on "Require two-step sign-in for owners and admins" in Admin › Security (setting
     `auth.adminMfa` = `on`, owner-reauth). When on, it works exactly like `required`.
   - an owner or admin who set up an authenticator anyway is asked for it whatever the policy (opt-in per person,
     as on GitHub); removing it themselves is allowed only when the policy is not `required`.
   - demo and `devNoMfa` stay as now (`off`).
2. **Trusted device, 30 days.** The code step gets "Trust this device for 30 days" (on by default on the phone and
   desktop apps, a tick box in a browser). Entering a code with it makes a device token: 32 random bytes, only its
   SHA-256 stored in `mfa_trusted_devices` (migration 138_a), bound to the person, expires 30 days after the code
   (absolute, never extended by use). The browser, the phone app's WebView and the desktop app keep it in a
   `__Host-mfa_device` cookie (HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age 30 days). A new sign-in of the same
   person that carries a live token counts as verified (`sessions.mfa_at`, method `trusted_device`, audited
   `auth.mfa_trusted_device_used`). A token of another person is ignored. All of a person's trusted devices end on:
   password change or reset, `mfa-reset` (owner, CLI, tenant command), role change to member, disable or delete,
   "Sign out everywhere", and "Forget trusted devices" in Settings › Security (lists them: device, created, last used).
   Why it is no weaker than today: a verified sign-in already keeps admin rights for its whole 30-day session; the
   token lets a new sign-in on that same device inherit the factor inside the same 30 days. First use on any other
   device always needs the code, so a leaked password alone never reaches admin work.

In, part B (after part A, larger):
3. **Step-up instead of a gate.** An owner's or admin's sign-in that has not entered its code is not stopped: it acts
   as a member everywhere until it does (the "effective role"), and admin work asks for the code then.
   - `AuthService.resolve` (auth/service.ts): when the policy applies and `sessions.mfa_at` is empty, `auth.user.role`
     becomes `member` and `auth.user.adminRole` keeps `owner`/`admin`; `session.mfaPending` becomes
     `session.elevation: 'needed'`. Every check that reads `auth.user.role` (29 places) then treats the sign-in as a
     member with no change.
   - `enforceAuth` (http/route.ts): an `admin`/`owner`/`*-reauth` endpoint for a sign-in with `adminRole` and
     elevation needed answers 403 `forbidden`, `params.reason` `mfa_required` (same reason as today, so older web
     builds still show their code step). The blanket rule "a pending sign-in reaches nothing but its code step" and
     `mfaPendingMay` go. `MFA_STEP` stays reachable.
   - **Role read from the database.** About 25 places read a person's role by id (`SELECT ... role FROM users`,
     `isTeamAdmin`, connections `store.ts` roleOf, skills managers, credentials, rooms, project access, AI tools in
     chat turns). They act for a request or a turn and must see the effective role, not the stored one. One function
     `actingRole(ctx, userId, actor)` in auth/roles.ts (new): `actor` is the request's AuthInfo or the turn's
     recorded `admin_ok`; every one of those places calls it. A turn records whether the sign-in that sent it was
     verified (`turns.admin_ok`, migration 479_b); scheduled runs record it from the sign-in that made the schedule
     (`schedules.admin_ok`, same migration), so a schedule made before the code runs with member powers.
     The miss check: `tests/unit/a-role-source.test.ts` fails when server code outside auth/roles.ts and the
     allow-listed display-only files reads `role` from `users` or calls `isAdmin(`/`isTeamAdmin(` on a stored role.
   - realtime/hub.ts: the socket stays open for a sign-in that needs elevation; admin-only events follow the
     effective role (they already filter on `auth.user.role`). Elevation done: the hub re-reads the session
     (`realtime.refreshSession(sessionId)`) so admin events start without a reconnect.
   - routes/downloads.ts: the `mfaPending` refusal goes; downloads follow the effective role.
   - connectors/remote-mcp/oauth.ts `mayGrantAdmin`: `mcp:admin` only from an elevated sign-in (unchanged meaning,
     new field name). Migration 136_a's removal stays.
   - chrome: a sign-in that needs elevation may pair a side panel; the panel gets `chrome_links.mfa_at` NULL and so
     member powers; it can never elevate itself (no code step in the panel; pairing again from an elevated sign-in
     raises it), as now.
   - Me (shared/src/api/auth.ts): `session.mfa` gets `policy: 'required' | 'team' | 'personal'` and
     `elevated: boolean` (`verified` kept as an alias one release for older apps).
   - Web: the full-page gate in App.tsx (`mfaPending` → `/mfa`) goes. `MfaGate` becomes a dialog,
     `<StepUpDialog>`, opened (a) when an owner or admin opens Admin, Settings › Team or any `/admin/*` page while not
     elevated, (b) by the API client on any 403 `mfa_required`, then retrying the call. First time: the QR code,
     key and recovery codes as now. A banner in Admin › Members for owners/admins without an authenticator stays
     (`mfaMissing`, only where the policy applies).
   - Phone app: the WebView shows the same dialog; nothing native changes. Admin shortcuts on the phone bar
     (`phoneBar.ts`) open the dialog the same way.
   - Admin endpoints called by the AI on a person's behalf (MCP group tools, team connection tools) follow the turn's
     `admin_ok`: the AI answers that the person must confirm with the code in Admin first.
4. Decision file `docs/decisions/<date>-admin-mfa-lighter.md` (below); `changes/admin-mfa-lighter.md`;
   docs/CONNECTIONS.md is not touched (no connection mode changes).

Out:
- account.trina.app's own console sign-in factor (trina-cloud) and the ops console: not this repo.
- Passkeys/WebAuthn (later; would make the step-up one tap).
- Any change to the 48-hour temporary passwords or the upload checks of the same decision.

## Steps

1. Plan (this file).
2. Part A on `feat/admin-mfa-trusted-device`:
   - migration `138_a_mfa_trusted_devices.sql` (check the highest `_a` on dev first: 137 today):
     `mfa_trusted_devices(id TEXT PK, user_id REFERENCES users ON DELETE CASCADE, token_hash TEXT UNIQUE, created_at,
     expires_at, last_used_at, label)`; additive only.
   - auth/mfa.ts: `mfaPolicy(ctx, userId, role)` → `'required' | 'team' | 'personal' | 'off'` (hosted, broker setup,
     broker-made connections; team setting; own enrolment); `mfaRequired` calls it. `trustDevice`, `trustedDeviceOf`,
     `forgetTrustedDevices(db, userId)`.
   - routes/auth.ts verifyMfa / confirmMfaEnrolment: body `trustDevice?: boolean`; sets the cookie.
   - auth/service.ts `signIn`: a live trust token of the same person sets `mfa_at` at once.
   - `endUserSessions`, password change/reset, `resetMfa`, role change (admin/users.ts), disable/delete,
     account-removal.ts: call `forgetTrustedDevices`.
   - Admin › Security: the switch (owner-reauth `PUT /api/admin/security/admin-mfa`), shown read-only with the
     reason when the policy is `required`. Settings › Security: trusted devices list and "Forget".
   - i18n in en/ko/id/ja/es (and zh where the file exists), `bun run check:i18n`.
3. Part B on `feat/admin-mfa-step-up` (after A merges): effective role, enforceAuth, roles.ts + the sweep + the miss
   check, migration `479_b_turn_admin_ok.sql` (check the highest `_b`: 478 today), hub, downloads, chrome, web dialog.
4. Decision file and changes file in each PR; `bun run typecheck`, `bun run check:prepush`, area unit tests; web e2e
   for the dialog at 1440 and 390, light and dark.
5. Revalidation text for 3.3.1 (for whoever holds the TAC draft, before its final submit): replace "owners and admins
   confirm every sign-in with a TOTP code" with what ships. Proposed wording in Decisions.

## Decisions

New `docs/decisions/<YYYYMMDD>-admin-mfa-lighter.md`, Supersedes: the "every owner's and admin's sign-in is pending"
rule and the "Left out" list of the 3.3.1 section of
[20261202-casa-admin-mfa-uploads](../../decisions/20261202-casa-admin-mfa-uploads.md) (the TOTP, secret, recovery
codes, resets, audit and the 1.1.2 and 5.2.1 sections stay). Its body:

- **Ask (owner, 2026-12-03):** the code at every sign-in on the phone is too much; ask only where Google data needs
  it, only for admin work, and trust a device for 30 days.
- **Rule:** the policy above (required on hosted servers and on servers that use the service's Google app; a team
  switch elsewhere, off by default; a person's own authenticator always counts); a sign-in without the code acts as a
  member and admin work asks for it (step-up); a device that entered it is trusted 30 days from then.
- **Why this still meets CASA 3.3.1:** no account reaches an admin function on a server of the assessed service
  without the second factor; the tester asked for exactly that ("every administrative account that can access ...
  team server administration pages"), and the ADA test guide does not fix the moment. A trusted device is the
  possession factor of a device that already passed the code, inside the 30 days a verified session already lasts
  (ASVS 4.0.3 V3.3.2, level 1: 30 days).
- **Proposed 3.3.1 evidence text:** "Team servers: owners and admins must pass an authenticator code (RFC 6238 TOTP or
  a one-time recovery code) before any administrative page, API or AI admin tool answers them, on every team server
  the service hosts and on every server that uses the service's Google app. Until then the sign-in has member rights
  only (403 mfa_required on every admin endpoint). A device that passed the code may be trusted for at most 30 days
  (device-bound random token, HttpOnly cookie, hashed at rest, ended by password change, reset or sign-out
  everywhere). Self-installed servers that do not use the service's Google app are operated by the customer; their
  owner can require the same."
- **Left out:** the team switch on a `required` server; a longer trust period; trusting a device from a recovery
  code (a recovery code never makes a trusted device).

## Risks

- **CASA.** The tester's text names "team owner/admin accounts" with no condition. Hosted servers keep the factor
  always, so the only servers that lose it are self-installed ones outside the service's Google app; if TAC reads the
  self-installed product as in scope, the answer is the team switch plus "the customer operates it", and the fallback
  is to make `team` default to on for new self-installed teams (one constant). Recommended order: ship part A first
  (trust + policy; the hosted gate unchanged), part B once the 3.3.1 evidence text above is the one TAC holds.
- **Step-up misses (part B).** Admin powers live in member-level endpoints and AI tools that read the stored role by
  id; one missed place is an admin function without the factor. Hence one `actingRole`, the sweep of every reader and
  the miss check test, plus a test per area that a non-elevated admin is refused there.
- **Policy flips.** A self-installed server that starts using the service's Google app becomes `required` on the
  next request: its owners and admins get the step-up dialog then; the Admin › Members banner says why.
- **Migrations:** 138_a (additive), 479_b (additive). Check both numbers on dev right before the PR.
- **Older apps:** reason `mfa_required` is unchanged; old web builds inside an updated server still show their full
  code step on that 403. `Me.session.mfa.verified` kept one release.
- Five app languages; phone (WebView dialog, 390 px) and desktop.

## Tests

- `tests/unit/a-admin-mfa.test.ts` extended: policy per server kind (hosted, broker setup, broker-made connection,
  own client, team switch on/off, personal enrolment, demo); trusted device: made only with a TOTP code, 30 days
  absolute, other person ignored, ended by each listed event, cookie flags.
- `tests/unit/a-admin-mfa-step-up.test.ts` (part B): a non-elevated admin is a member on member endpoints, chat
  works, every admin endpoint answers 403 mfa_required, socket stays open without admin events, download allowed per
  member rights, panel pairing gives member powers, mcp:admin refused, a turn and a schedule made before the code use
  member powers, elevation mid-session takes effect without a new sign-in.
- `tests/unit/a-role-source.test.ts` (miss check), `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`,
  `bun run check:prepush`, web unit tests for the dialog, web e2e owner flow (sign in → chat → Admin → code → back).

## Result

Filled in at the end.
