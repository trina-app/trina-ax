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
- **Rule, code step** (`server/src/routes/auth.ts` withCodeLimit, `server/src/auth/rate-limit.ts`):
  - every code: 5 wrong per sign-in session in 15 minutes;
  - recovery codes: nothing more. A recovery code is never refused by a per-person or per-network counter; each try
    costs a sign-in and a slow hash;
  - authenticator codes on a **known network** (`mfa_code_nets`, migration 139_a: a /24 or /48 where the person passed
    the code step in the last 90 days; recorded only after a right code, never after a password): nothing more, so
    an attacker on the same carrier NAT or office network, or the person's own typo, never locks them out there;
  - authenticator codes on any other network (`codeNet`: an IPv4 /24, an IPv6 /48, one bucket when the IP is unknown):
    10 wrong a day for that network (1 while the person is under attack; a network's first code is always checked),
    and at most 100 wrong a day across all such networks (`mfaUnknownDayKey`);
  - per person, a count of every wrong code that never refuses: at 20 a day the person is under attack and the
    person and the owners are told (Activity, at most once an hour);
  - a trusted device skips the code step at sign-in; a new password and an authenticator reset clear every counter
    (and the reset the known networks).
- **Why this bound is enough:** a TOTP guess hits with p = 3e-6 (6 digits, the step before and after accepted).
  Known networks are made only by passing the code, so the attacker has none. With the password and N unknown
  networks an attacker gets at most min(100, about 20 + N) checked guesses a day, whatever N: N = 1: 10 (0.003 %),
  N = 100: 100 (0.03 %), unlimited networks (an IPv6 /32 has 65,536 /48s): 100, **3e-4 = 0.03 % a day** at worst.
  Every guess needs the password, the owners are told within the hour, and any new password ends it (counters cleared,
  sessions ended). A recovery code (10 of 31^10) hits with p ~ 1.2e-14; with 5 tries per sign-in per 15 minutes and
  each sign-in costing a password check, even 10^6 tries a day stay ~1e-8.
- **Who can still be refused:** a right authenticator code on a network the person never passed on, after the
  attacker spent that network's or the day's unknown-network budget. The person then uses a recovery code, a known
  network or a trusted device; none of those can be filled by the attacker.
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
