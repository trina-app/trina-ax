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
  - per sign-in session: 5 wrong codes in 15 minutes;
  - per person and network (`codeNet`: an IPv4 /24, an IPv6 /48, one bucket when the IP is unknown): 10 wrong
    authenticator codes and 10 wrong recovery codes a day;
  - per person, across networks: a count of wrong codes a day that never refuses. At 20 the person is under attack:
    the person and the owners are told (Activity, at most once an hour) and a network gets 1 wrong authenticator code a
    day instead of 10. A network's first code is always checked;
  - a recovery code is never refused by a per-person counter; a trusted device skips the code step at sign-in;
  - a new password and an authenticator reset clear every counter of the person.
- **Why this bound is enough:** a TOTP guess hits with p = 3e-6 (6 digits, the step before and after accepted). With
  the password and N networks an attacker gets at most about 20 + N checked guesses a day: (20 + N) x 3e-6 expected
  success a day, N = 1: 0.006 %, N = 100: 0.04 %, N = 1,000: 0.3 %. Every guess needs the password, the owners are told
  within the hour, and any new password ends it (counters cleared, sessions ended). A recovery code (10 of 31^10) hits
  with p ~ 1.2e-14: 10 a network a day leaves 10^6 networks at ~1e-7 a day. Accepted cost: someone on the attacker's
  /24 or /48 who mistypes while the person is under attack waits a day on that network (a recovery code, another
  network or a trusted device still works).
- **Why not per person:** any per-person limit that refuses is one an attacker with the password can fill from new
  sign-ins, which are free once the password is known; the daily limits did exactly that (24 h lockout, renewable).
- **Rule, enrolment** (`startMfaEnrolment`, body `ReauthFields`): starting to add an authenticator (and starting again,
  which replaces an unconfirmed secret) needs the password again or a Google check, except in a sign-in at its code
  step made in the last 10 minutes. Every way that makes such a sign-in proved a secret just now (password, Google,
  invite, reset link, setup); the desktop app's one-time code is minted only by a sign-in past its code step. An older
  pending sign-in is told to sign in again (`reason: 'reauth_required'`; an account without a password cannot run a
  Google check from its code step). Confirming needs a code of the secret only the started request saw. New recovery
  codes stay admin-reauth, an owner's reset owner-reauth, the CLI `mfa-reset` the server operator's.
- **Rule, trusted device:** bound to the person's password hash and `user_mfa.enabled_at` when the code was entered
  (migration 139_a `bound`); a change of either by any build ends it; rows from before (no binding) are not trusted.
- **Rule, open sockets:** the realtime hub's sweep (every 60 s) closes every open socket whose sign-in needs its code
  now, whatever made it pending (Google connected by any writer, the setting, an enrolment, a promotion, a restore).
- **Tests:** `tests/unit/a-r2-auth.test.ts`.
- **Version impact:** patch (security fixes; one optional request field; nothing removed).
