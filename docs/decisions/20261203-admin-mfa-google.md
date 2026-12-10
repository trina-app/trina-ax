# Two-step sign-in is required for owners and admins while the team has Google data; a device may be trusted 30 days

- Date: 2026-12-03
- Status: superseded by [20261205-admin-step-up-mfa](20261205-admin-step-up-mfa.md) (the code limits and recovery parts it kept stay)
- Supersedes: for servers that hold Google data, the opt-in default ("personal") of
  [20261202-admin-mfa-opt-in](20261202-admin-mfa-opt-in.md); the "Left out: trusted devices" line there. Everything
  else of [20261202-casa-admin-mfa-uploads](20261202-casa-admin-mfa-uploads.md) 3.3.1 (how the code is checked, stored,
  recovered and audited, what a pending sign-in reaches) stays.
- Branch: feat/admin-mfa-google (the owner, 2026-12-03; CASA 3.3.1)

- **Ask (owner, 2026-12-03):** two-step sign-in for team-server owners and admins is mandatory only when the team uses
  Google data through the service; without Google it stays optional. A device that entered the code may be trusted for
  30 days. CASA 3.3.1 reads, for this product: "admins who can reach Google data must use MFA".
- **Rule:** `server/src/auth/mfa.ts` `mfaPolicy` gets the level `google`. Levels, weakest first: `off` (demo, a
  developer's own server, unit tests) < `personal` (default: only people who set up an authenticator) < `team` (the
  owner's switch `auth.adminMfa`) < `google` < `server` (`MYCEL_ADMIN_MFA=required`). `team`, `google` and `server`
  ask every owner and admin; anyone who set up an authenticator is always asked.
  - **Google data** = any stored Google connection with its tokens: a person's own Drive (`drive_connections`), a Drive
    shared with the team (`drive_team_shares` with `secret_enc`), a Gmail, Calendar, Docs or Sheets connection
    (`integrations.google_app` with `secret_enc`), personal or team, through the server's own Google client or the
    service's (broker). "Sign in with Google" (`login_identities`) is a way in, not Google data, and does not count. A
    member's connection counts as much as the team's: an admin can change where the team's data goes either way.
  - **Cost:** one query of three `EXISTS` on small tables, run only for owners' and admins' requests (members' requests
    never read it).
  - **Sign-ins that exist when Google is connected** are held at their code step on their next request (no grace
    period). The web app, the phone app's WebView and the desktop app all show the code step on 403 `mfa_required`, and
    enrolment works inside that sign-in, so this is no lockout. Until the code is entered that sign-in reaches only
    its code step; Chrome side-panel links paired from it are held the same way (chrome/panel.ts copies `mfa_at`).
  - **MCP connectors:** the re-audit of 2026-12-03 (on dev, `connectors/remote-mcp/oauth.ts` adminScopeVerified) keeps
    whether the approving sign-in entered its code on the connection's own session row and refuses `mcp:admin` once
    two-step sign-in applies to the person (`mfaRequired`, which includes the `google` level): an MCP app approved
    without a code before Google was connected loses group management at its next group tool and is connected again.
  - **Why no grace period:** a review of the first draft (a grace period from the time Google was first seen) found
    that removing and adding Google again let a sign-in held at its code step do admin work without a code; a grace
    period also broke the CASA statement below.
  - **Google removed:** the team setting decides again; people who enrolled keep being asked (unchanged rule).
  - **Removing one's own authenticator:** there is no such action (only an owner's reset, the server CLI or the tenant
    command), so the `google` level needs no refusal of its own.
  - **Screens:** Admin › Sign-in methods › Security shows the switch on and read-only with the reason (the answer of
    `GET /api/admin/admin-mfa` gets `google`); the owner's own choice is kept for when Google goes. Admin › Members lists
    owners and admins without an authenticator (`mfaMissing`) with the Google reason. Before Google opens, an owner or
    admin without an authenticator reads that owners and admins will need two-step sign-in. `Me.session.mfaPolicy`
    (owners and admins only) carries the level.
- **Trusted device (plan/admin-mfa-lighter part A 2):** "Trust this device for 30 days" at the code step (ticked by
  default in the phone and desktop apps, not in a browser). Only an authenticator code makes one, never a recovery
  code. 32 random bytes; only the SHA-256 is stored (`mfa_trusted_devices`, migration 138_a) with the person, the
  client and the user agent; the device keeps it in `__Host-mfa_device` (HttpOnly, Secure, SameSite=Lax, Path=/,
  Max-Age 30 days; `mycel-dev-mfa_device` on a plain-http dev server). Expiry is absolute, 30 days after the code,
  never extended by use. Every way in goes through `AuthService.signIn` (password, Google sign-in in a browser and in
  the apps, invite, team link, reset link, setup, the desktop app's one-time code): a live token of the same person
  marks the new sign-in verified, audited `auth.mfa_trusted_device_used`; another person's token is ignored. The phone
  app's WebView keeps the cookie (shared cookies on iOS, the WebView's cookie manager on Android; leaving the team
  clears it); the desktop app keeps it in the team's partition and copies it with the session cookie between its LAN
  and relay addresses. All of a person's trusted devices end with every "end all sessions" event
  (`endUserSessions`: password change, password reset, authenticator reset by an owner, the CLI or the tenant command,
  disabled, deleted, a Google sign-in disconnected), a role change to member, and "Forget trusted devices" in
  Settings › Security (lists the devices; audited `auth.mfa_trusted_devices_forgotten`).
- **Why this meets CASA 3.3.1:** no owner or admin reaches an admin function of a server that holds Google data
  without having passed the second factor on that device within 30 days, including sign-ins made before Google was
  connected, and a first sign-in on any other device always
  needs the code, so a leaked password alone never reaches admin work. A verified session already lasts 30 days; the
  trusted device lets a new sign-in on the same device inherit the factor inside the same window (ASVS 4.0.3 V3.3.2,
  level 1: 30 days). The hosted servers keep `MYCEL_ADMIN_MFA=required` where TAC wants every admin asked regardless.
- **Lockout safety (0.34.0):** the code step and enrolment stay reachable from every way in when the policy flips;
  `tests/unit/a-admin-mfa.test.ts` signs an owner in after Google is connected by password, Sign in with Google, the
  desktop app's code and an invite, enrols and reaches the app, and checks a trusted device skips the code.
- **Left out:** step-up instead of the gate, member powers until the code (plan/admin-mfa-lighter part B); a longer
  trust period; trusting a device from a recovery code; per-device "forget" (all at once only).
- **Version impact:** minor (a new policy level, a new choice at the code step, two new endpoints; nothing removed).
