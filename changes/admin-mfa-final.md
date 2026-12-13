- Teams Trina hosts: owners and admins confirm it's them the first time they open **Admin** on a device (a passkey, a
  texted code where texts are on, an authenticator app or a recovery code), then that device doesn't ask again for 30 days. Members, sign-in,
  sign-up, the first setup and connecting the team's first AI never ask. Self-installed servers that use Trina's Google
  or Slack connection do the same by default (`MYCEL_ADMIN_STEP_UP=off` turns it off); other self-installs stay off
  unless `MYCEL_ADMIN_STEP_UP=on`.
- Help: a new "Two-step verification" section in Settings and search (all six languages) says when you're asked, the
  ways to confirm, the 30-day trusted device, how to remove a way, and what to do when every way is lost.
