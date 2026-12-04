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
    the real person's (a per-person, then a per-network "end the oldest" were each a lockout). Rows stay bounded by the
    30 minutes: the session sweep deletes overdue held sign-ins (never by ending someone else's);
  - the code is spent and the sign-in verified in one transaction, only while the sign-in still exists: a sign-in
    ended during the slow hash gets 401 and its recovery code (or TOTP step) is not used up;
  - **one unit for "known"**: the exact address (an IPv4 address or an IPv6 /64) where the person passed the code step
    in the last 90 days (`mfa_code_nets`, migration 139_a; at most 20 a person; recorded only after a right code; never
    the unknown-address bucket, never through the office tunnel, ignored when older than the current authenticator).
    An address next to a known one is just unknown (a DHCP change on IPv4 means a new address);
  - from a **known address**: 50 wrong authenticator codes and 50 wrong recovery codes a day from it;
  - from **any other address**: also 50 and 50 a day per address; authenticator codes 10 a day per network (`codeNet`
    /24 or /48; 1 while the person is under attack; a network's first code is always checked) and **100 a day across
    all unknown addresses**; wrong recovery codes **20 a day per network** (/24 or /48) and 50 a day per address. The
    per-person count of wrong recovery codes from unknown addresses only triggers the notice and never refuses a code
    (#1040 review): checks run at most about 74 a second (2 running per person, 2 scrypt slots), so the worst case
    against a ~50-bit recovery code is about **8e-8 a day**, and the person is told at 20 wrong a day;
  - recovery checks (scrypt, off the event loop, two at a time server-wide): one at a time per sign-in and per
    (person, address); a second at once is refused and counted. From unknown addresses at most two per person are
    queued or running (more: refused at once, not counted). Waiting checks are served **one person at a time in turn**,
    and a check from the person's known address goes first (the line's memory bound applies only to checks from unknown
    addresses, and a refusal for a full line is decided before anything is counted). So no account delays another by
    more than one check, and
    guesses from elsewhere never take the person's place on their own address;
  - per person, a count of every wrong code that never refuses: at 20 a day the person and the owners are told
    (Activity, at most once an hour);
  - a trusted device skips the code step at sign-in; a new password and an authenticator reset clear every counter
    (and the reset the known networks).
- **Why this bound is enough** (a TOTP guess hits with p = 3e-6: 6 digits, the step before and after accepted). Every
  guess needs the password; the owners are told within the hour; any new password ends it:
  - **unknown addresses**, any number of them (an IPv6 /32 has 2^32 /64s): at most 100 wrong a day = **0.03 % a day**;
  - **the person's known address shared with the attacker** (one NAT, the server's own loopback): 50 a day =
    **0.015 % a day**; an attacker inside several of the person's known addresses adds 50 a day for each (20 at most);
  - **recovery codes** (10 of 31^10, p ~ 1.2e-14 a guess): negligible at any of these rates; the limits there protect
    the server's CPU and fairness.
- **Residuals (accepted, stated).** The only ways left to delay the real person:
  - an attacker with the password on **their exact address** (an IPv4 address, often a shared NAT, or their IPv6 /64)
    shares that address's 50 wrong codes of each kind a day and its one recovery check at a time;
  - on addresses the person never passed on, the attacker can spend the day's 100 unknown-address authenticator codes:
    a right authenticator code from a brand-new address then waits a day. Recovery codes have no such day budget, but
    an attacker who keeps the person's two unknown-address checks running can make the person's recovery check from a
    brand-new address get 429 for as long as the attack lasts;
  - a trusted device is never affected, nor are the person's other known addresses;
  - the office tunnel's client address comes from a header (`CF-Connecting-IP`) that a program on the server could
    also send, and the server cannot tell the real connector from it, so a request through the tunnel never makes or
    uses a known address. Staff who reach the office server only through its internet address are always under the
    unknown budgets and should keep a trusted device. (A trusted device is not minted from a recovery code: decision
    20261203-admin-mfa-google.)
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
