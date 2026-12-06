# Owners and admins confirm with a second factor when they open the administrative interface, not when they sign in

- Date: 2026-12-05
- Status: accepted
- Supersedes: the sign-in gate of [20261202-casa-admin-mfa-uploads](20261202-casa-admin-mfa-uploads.md) (3.3.1 only),
  [20261202-admin-mfa-opt-in](20261202-admin-mfa-opt-in.md), the `google` level and the fixed 30-day trusted device of
  [20261203-admin-mfa-google](20261203-admin-mfa-google.md), and the team-Google rule of
  [20261204-admin-mfa-team-google-only](20261204-admin-mfa-team-google-only.md) (its drop of a person's own Google
  tokens on an admin's reset stays).
- Branch: fix/admin-step-up-mfa (the owner, 2026-12-05; CASA 3.3.1; two reviews)

- **Ask (owner, 2026-12-05):** CASA 3.3.1 reads "administrative interfaces enforce MFA for all administrative accounts".
  Owners and admins must not be slowed down in ordinary use, and nobody may be locked out of the app.
- **Rule:**
  - Signing in never asks for a second factor. Members are never asked.
  - The **administrative interface** is management: every contract endpoint with auth `admin`, `admin-reauth`, `owner`
    or `owner-reauth`, and every in-process management action (a project's members or folder changed for someone
    else's project, a managed folder moved or deleted for good, a team connection changed, a team skill applied or
    approved, a guest given the team's AI, the owner's system jobs). It answers an owner's or admin's sign-in only
    after a **step-up** (`sessions.mfa_at`); before, `403` with `params.reason` `step_up_required`. Data reach is not
    management: an admin's own reading and writing of team files and what Trina AI sees for them stay as they are.
  - One check everywhere: `canManage(auth)` for requests, `isManager(principal)` for in-process code. Principals get
    `manage` from the work being done (`auth/manage-context.ts`): a request from its sign-in, an AI tool call from its
    turn's requesting sign-in (`turns.session_id`, read live at each call). A scheduled run, a turn nobody asked from a
    sign-in, Slack and start-up recovery never manage. A unit test fails on a new raw `role === 'owner' | 'admin'` check
    outside a pinned list of data-reach and display uses.
  - The owner's Welcome steps (contract `stepUp: 'setup'`) skip the step-up for the **owner only**, and only while the
    Welcome is neither finished nor dismissed, the team is less than 7 days old, and the owner has no method yet,
    whichever ends first. Team catalog pack installs, group and team-link changes and the AI connection list are never
    setup. A few reads ordinary screens make (`stepUp: 'member-view'`: the groups
    list, skill changes, the office update banner, the pack catalog) answer what a member would see instead of 403.
  - Realtime events of the administrative interface (a team AI sign-in's steps, the owner's backup, restore, update and
    export jobs) go only to sockets whose sign-in may manage at the time.
- **Methods** (Settings › Two-step verification):
  - an **authenticator app** (TOTP) with ten **recovery codes**, made with the first method on every path;
  - **Google's own 2-Step Verification**: a Google sign-in whose id_token has `amr` "mfa" and an `auth_time` within 30
    days steps that sign-in up, and "Confirm with Google" (a re-check bound to the sign-in, `max_age=0`, the same
    claims, `auth_time` within 5 minutes, the Google account linked to the person) works for people with a password
    too. No `auth_time`, or `amr` without "mfa", is never MFA. `hwk` and `swk` alone do not count until a real-account
    test shows "mfa" with them. Federated `amr` needs the "Authentication strength claims" and "Session age claims"
    of the Google client (Google Auth Platform › Settings › Advanced), so it works with our verified client (hosted
    servers, directly or through the hosting service); a self-hosted server's own client usually cannot use it, and its
    people use the authenticator app.
  - **SMS** comes later (phase 1b, design in the plan); **e-mail codes and passkeys never**.
- **Changing methods needs a step-up with a method the person has** (users.google_mfa_seen_at makes a Google-only person
  "have one"). That includes the **Google login** of an owner or admin: linking, replacing or removing it needs a
  stepped-up sign-in, so a password alone can neither link a thief's Google and step up with its 2-Step Verification
  nor remove the owner's and reopen the first-method path. Any link change also ends Google's earlier vouching, every
  trusted device (they are bound to the linked Google account) and the step-up of every sign-in of the person. The
  **first** method, with none at all (Google that never vouched is none: no 2-Step Verification, or the client's
  claims off): Confirm with Google, or the authenticator app behind the password again (or a fresh Google check for an
  account without one), so nobody is left without a way in. That last case is **trust on first use**: whoever holds an admin's password before the admin set up a method
  can add their own authenticator. The owners and the person are told when an authenticator is added, the owner sees
  who has a method in Admin › Members and can reset it, and before this change the same person could do admin work with
  the password alone.
- **Contexts end with their work:** a request's (or an AI tool call's) managing context is spent once it settles, so
  a timer, loop or service a request happened to start never manages later with it.
- **Wrong codes** never end a sign-in: 10 authenticator codes wrong in one sign-in lock its authenticator step-up for 15
  minutes; 10 of one person within 15 minutes, counted only from devices they have not trusted, lock the person's; the
  owners are told. A recovery code and Confirm with Google still work while locked (other factors), so someone with
  only the password cannot keep the real person out.
- **An owner's or admin's password change** (or first password) ends their other sign-ins, so it needs a stepped-up
  sign-in (a code, a trusted device, or Confirm with Google with its 2-Step Verification): a leaked password alone
  cannot sign the real owner out. The forced change of a temporary password stays as it was; members are unchanged. The per-network limits of
  [20261203-mfa-code-limits-per-network](20261203-mfa-code-limits-per-network.md) stay.
- **Trusted device:** a step-up with an authenticator code or Google trusts the device (never a recovery code). It
  **slides**: any use of the app on that device renews it (at most hourly, the cookie's `Max-Age` re-issued; owner,
  2026-12-05), and it ends after **30 days without use**. It ends at once with a password change or reset, an
  authenticator reset or removal, any role change, "Sign out of all devices", the person's "Forget trusted devices" and
  the owner's "Reset two-step verification" in Admin › Members (which also ends the person's sign-ins); each also
  clears the step-up of the person's open sign-ins, Chrome panels and MCP connector anchors. A shared browser keeps one
  device cookie: a second person's step-up there replaces the first's. Cookie: `__Host-mfa_device`, HttpOnly, Secure,
  SameSite=Lax, Path=/ (CASA 2.2.1: a random 32-byte token, only its SHA-256 stored, bound to the person's password
  hash, authenticator and linked Google account; that binding is new in this version, so every device trusted before asks once after the update, and a rollback to 0.38.x does not carry devices trusted after it).
- **No absolute cap, deliberately:** CASA v2.1.1 has no session-length requirement (checked by the owner against the
  spec). NIST SP 800-63B rev 4 and OWASP ASVS 5.0 recommend periodic re-authentication even with active use; CASA does
  not test it, and a trust that slides with use is what people expect from Google. A sign-in itself still ends 30 days
  after it was made (`SESSION_TTL_MS`, absolute), so the password or Google is proved again at least monthly.
- **Self-hosted servers** get nothing from us (no broker, relay or SMS). Their operator may set `MYCEL_ADMIN_STEP_UP=off`;
  it is honoured only on a server that is not hosted and uses no Trina broker of any kind (`MYCEL_GOOGLE_DRIVE_BROKER_URL`,
  `MYCEL_SLACK_BROKER_URL`), and it then also stops the edition's implicit self-install broker default. Elsewhere it is
  ignored and logged. A self-hosted server with its own Google client is outside our CASA scope. The control plane
  could also refuse broker calls from a server that reports it off; not done.
- **Removed:** the team switch "Require two-step sign-in for owners and admins" and `GET`/`PUT /api/admin/admin-mfa` (no
  native shell read them), `Me.session.mfa` and `mfaPolicy` (replaced by `Me.session.stepUp`), the sign-in code step,
  held sign-ins, the Members "no authenticator yet" card, the Google note in the team dialogs. `MYCEL_ADMIN_MFA` is a
  no-op with a start-up notice. Migration `140_a` (additive).
- **Recovery for the owner:** recovery codes; the server CLI `mycel-ctl mfa-reset --username`; for hosted teams the
  hosting service's tenant command after its identity check ([docs/MFA-RESET.md](../MFA-RESET.md)).
- **Accepted (N2, review of the QA fixes):** an AI tool asked by an owner or admin whose sign-in has not confirmed answers
  the step-up message where a confirmed sign-in would have been allowed (`server/src/chat/step-up.ts`), so that person
  learns that a project, folder or skill of that name exists, though they cannot open it yet. They are an owner or admin
  of the team: a confirmed sign-in sees it anyway, and a step-up message sends them to the right fix where "not found"
  sent them to create it again.
- **The Welcome's window (QA fixes):** its setup endpoints answer the owner without a step-up only while the owner has no
  method, the team is under 7 days old and the Welcome is open; the end screen's reads for an hour after it was finished,
  under the same conditions; the writes there are only what the Welcome's steps do (its own team group, the team's first
  AI connection, the team link it made). The owner's own Welcome progress never asks, but finishing or reopening it does.
- **Version impact:** minor (0.39.0): a new step and a new Settings page are visible, a team switch and an endpoint go.
