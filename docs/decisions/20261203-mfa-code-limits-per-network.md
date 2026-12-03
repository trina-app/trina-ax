# Code-step limits count per sign-in and per network, never per person; adding an authenticator needs a fresh proof

- Date: 2026-12-03
- Status: accepted
- Supersedes: the per-person daily code limits (20 authenticator codes, 50 recovery codes a day) of the re-audit of
  2026-12-03 (plan `docs/AGENTS/plan/20261203-0343-reaudit-1203-server.md`); "a first enrolment needs only the
  password" of [20261203-admin-mfa-google](20261203-admin-mfa-google.md) (it now needs the password again unless the
  sign-in is minutes old). Everything else there stays.
- Branch: fix/r2-auth-chat (round 2 of the re-audit of 2026-12-03)

- **Ask (owner, round 2 of the re-audit):** an attacker's failures must never block the real person, while brute force
  stays infeasible; a stolen session cookie must not be able to add the thief's authenticator.
- **Rule, code step** (`server/src/routes/auth.ts` withCodeLimit, `server/src/auth/rate-limit.ts`,
  `server/src/auth/service.ts` limitHeldSignIns). Sign-ins with the right password are free, so what bounds guessing
  is the **supply of tries**, not only per-window keys:
  - every sign-in: 5 wrong codes in 15 minutes, and **10 wrong codes in all** (`sessions.mfa_failures`, no window):
    then it ends. A sign-in held at its code step ends after **30 minutes** without a code (`code_due_at`), and a
    person keeps at most **5 held sign-ins per network** (`held_net`): a new one ends the oldest of that same network
    only, so sign-ins made elsewhere never end the real person's (a global "end the oldest" was itself a lockout);
  - the code is spent and the sign-in verified in one transaction, only while the sign-in still exists: a sign-in
    ended during the slow hash gets 401 and its recovery code (or TOTP step) is not used up;
  - authenticator code on a **known network** (`mfa_code_nets`, migration 139_a: a /24 or /48 where the person passed
    the code step in the last 90 days, recorded only after a right code, never for the unknown-address bucket or a
    request through the office tunnel, ignored when older than the current authenticator): **200 wrong a day on that
    network, 50 from one address** (IPv4 address, IPv6 /64);
  - authenticator code on any **other network** (`codeNet` /24 or /48): 10 wrong a day for that network (1 while the
    person is under attack; a network's first code is always checked), 50 from one address, and **100 a day across all
    such networks**;
  - **recovery code**: on a network the person never passed on, 20 wrong a day for that network; on a known network 50
    wrong a day from one address. Its scrypt runs off the event loop (`crypto.scrypt`), two at a time server-wide (32
    waiting at most), one per sign-in and two per person at once (more: 429 for that person only, so one account's
    flood never refuses anyone else);
  - per person, a count of every wrong code that never refuses: at 20 a day the person and the owners are told
    (Activity, at most once an hour);
  - a trusted device skips the code step at sign-in; a new password and an authenticator reset clear every counter
    (and the reset the known networks).
- **Why this bound is enough** (a TOTP guess hits with p = 3e-6: 6 digits, the step before and after accepted). Every
  guess needs the password; the owners are told within the hour; any new password ends it:
  - **unknown networks**, any number of them (an IPv6 /32 has 65,536 /48s): at most 100 wrong a day = **0.03 % a day**
    (one network: 10 = 0.003 %);
  - **a known network the attacker shares** (an office, a carrier NAT, the server's own loopback): at most 200 a day on
    that network, 50 from one address: **0.06 % a day** worst case (0.015 % from one address). An attacker inside several
    of the person's known networks adds 200 a day for each;
  - **recovery codes** (10 of 31^10, p ~ 1.2e-14 a guess): even 10^6 tries a day are ~1e-8; the limits there protect
    the server's CPU (two slow hashes at a time) more than the codes.
- **Residuals (accepted, stated):**
  - An attacker with the password on the person's own known network can keep that person's two recovery-check slots
    busy, so the person's right recovery code may get a 429 ("try again in 2 seconds"). Their supply there is 50 wrong
    codes a day per address: with ~30 ms a check, even all 254 addresses of a /24 (12,700 checks) keep it busy for about
    3 minutes a day. A trusted device is never affected.
  - The office tunnel's client address comes from a header (`CF-Connecting-IP`) that a program on the server could
    also send, and the server cannot tell the real connector from it, so a request through the tunnel never makes or
    uses a known network. Staff who reach the office server only through its internet address are always under the
    unknown-network limits: an attacker with the password who spends the day's 100 unknown-network codes makes their
    next authenticator code wait for the next day. Recovery codes and trusted devices still work. (A trusted device is
    not minted from a recovery code: decision 20261203-admin-mfa-google.)
- **Who can still be refused:** a right authenticator code where the attacker spent the budget (that unknown network,
  the day's 100 unknown-network codes, or the 200 of a shared known network). The person then uses a recovery code,
  another known network or a trusted device; the attacker cannot fill those for them (a recovery code from an
  unknown network the attacker also uses is the one remaining edge: 20 a day there).
- **Left out:** owner re-check for resetting an admin's password or making their reset link (a stolen owner cookie
  could reset an admin and enrol on that account): it needs request and screen changes in Admin › Members; a follow-up.
  A Google-only account's trusted device is bound to the authenticator but not to its Google identity (no password
  hash): listed, not changed.
- **Why not per person:** any per-person limit that refuses is one an attacker with the password can fill from new
  sign-ins, which are free once the password is known; the daily limits did exactly that (24 h lockout, renewable).
- **Rule, enrolment** (`startMfaEnrolment`, body `ReauthFields`): starting to add an authenticator (and starting again,
  which replaces an unconfirmed secret) needs the password again or a Google check, except in a sign-in at its code
  step whose secret was proved in the last 10 minutes: `sessions.proved_at` (migration 139_a), set by
  `AuthService.signIn` for password, Google, invite, reset link, team link and setup sign-ins. A sign-in made with the
  desktop app's one-time code inherits the minting browser sign-in's `proved_at` (never now: a code minted under
  'personal' and redeemed after Google is connected is pending and young but proved nothing); Chrome panel and MCP
  connector rows have none; rows from before have none. An older
  pending sign-in is told to sign in again (`reason: 'reauth_required'`; an account without a password cannot run a
  Google check from its code step). Confirming needs a code of the secret only the started request saw. New recovery
  codes stay admin-reauth, an owner's reset owner-reauth, the CLI `mfa-reset` the server operator's.
- **Rule, trusted device:** bound to the person's password hash and `user_mfa.enabled_at` when the code was entered
  (migration 139_a `bound`); a change of either by any build ends it; rows from before (no binding) are not trusted.
- **Rule, open sockets:** the realtime hub's sweep (every 60 s) closes every open socket whose sign-in needs its code
  now, whatever made it pending (Google connected by any writer, the setting, an enrolment, a promotion, a restore).
- **Tests:** `tests/unit/a-r2-auth.test.ts`.
- **Version impact:** patch (security fixes; one optional request field; nothing removed).
