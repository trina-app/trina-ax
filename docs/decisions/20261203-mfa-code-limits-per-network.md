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
    person keeps at most **5 held sign-ins per address** (`held_net`: an IPv4 address or an IPv6 /64): a new one ends
    the oldest of that same address only, so sign-ins made elsewhere, also a neighbour on the same /24 or /48, never end
    the real person's (a per-person, then a per-network "end the oldest" were each a lockout);
  - the code is spent and the sign-in verified in one transaction, only while the sign-in still exists: a sign-in
    ended during the slow hash gets 401 and its recovery code (or TOTP step) is not used up;
  - authenticator code on a **known network** (`mfa_code_nets`, migration 139_a: a /24 or /48 where the person passed
    the code step in the last 90 days, recorded only after a right code, never for the unknown-address bucket or a
    request through the office tunnel, ignored when older than the current authenticator): **200 wrong a day on that
    network, 50 from one address** (IPv4 address, IPv6 /64);
  - authenticator code on any **other network** (`codeNet` /24 or /48): 10 wrong a day for that network (1 while the
    person is under attack; a network's first code is always checked), 50 from one address, and **100 a day across all
    such networks**;
  - **recovery code**: on a network the person never passed on, 20 wrong a day for that network and **100 a day from
    all such networks together**; on a known network 50 wrong a day from one address (no network-wide or per-person
    ceiling there). Its scrypt runs off the event loop (`crypto.scrypt`), two at a time server-wide; a check from a
    known network goes **before** every waiting check from other networks; one check at a time per sign-in and per
    person and address (a second at once is refused with 429 and still counted: no free retries);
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
- **Residuals (accepted, stated).** The only way left to delay the real person, other than spending budgets on
  networks they never passed on, is an attacker with the password on **their exact address** (an IPv4 address, often a
  shared NAT, or their IPv6 /64):
  - there the attacker shares the person's 50 wrong recovery codes and 50 wrong authenticator codes a day for that
    address, and the one check in flight per address (the person's right recovery code may get "try again in 2
    seconds" while the attacker's check runs);
  - a trusted device is never affected; another known network of the person is not either.
  - On networks the person never passed on, the attacker can spend the day's 100 unknown-network authenticator codes
    and 100 unknown-network recovery codes for everyone of that person: a right code from a new network then waits a
    day (a known network or a trusted device still works). This is the price of bounding guesses from unlimited
    networks.
  - The office tunnel's client address comes from a header (`CF-Connecting-IP`) that a program on the server could
    also send, and the server cannot tell the real connector from it, so a request through the tunnel never makes or
    uses a known network. Staff who reach the office server only through its internet address are always under the
    unknown-network limits above (recovery codes there too) and should keep a trusted device. (A trusted device is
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
