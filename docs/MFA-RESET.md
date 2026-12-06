# Resetting an owner's or admin's two-step verification on a hosted team

When an owner or admin has lost every two-step verification method (their phone with the authenticator app, their
recovery codes, the phone number for text-message codes on a hosted team, and Google's 2-Step Verification), they can still sign in and use the app as a member does: only the
admin pages are closed to them (docs/decisions/20261205-admin-step-up-mfa.md). Someone has to remove their methods so
they can set up new ones. In order:

1. **The team's owner**, for an admin (not for the owner's own account; an admin cannot reset anyone): Admin › Members ›
   the person › "Reset two-step verification", with the owner's password again. The admin's methods (the text-message
   number too: a reset after a SIM swap removes the attacker's number), trusted devices and sign-ins end; the owners
   are told.
2. **A self-hosted server:** whoever runs it, on the server: `sudo mycel-ctl mfa-reset --username <name>` on a Linux
   install, or the server's `admin.js mfa-reset --username <name>` elsewhere.
3. **A hosted team** (the owner is locked out, or an admin the owner cannot reset): the hosting service's tenant command
   `mfa-reset`, or `sudo mycel-ctl mfa-reset --username <name>` on the team's VM, run by an operator **only after the
   identity check below**.

## The identity check (hosted teams)

The reset gives the admin interface to whoever proves the account, so the operator checks who asks before running it.
All of these, recorded in the support ticket (never the password or a code):

1. The request comes from the e-mail address of the team's billing account or of the account itself, and the
   operator replies to that address (not to an address the request names) to confirm it.
2. On a call, the person signs in to the team with their password (or Google) while the operator watches the team's
   audit log for that sign-in (`auth.login`, its time and network) and matches it with what the person says.
3. For the owner's own account: the billing account's last payment (date and amount) or, on a free plan, the team's
   creation date and the setup e-mail address.
4. A second operator approves the ticket before the command runs.

Then the operator runs the tenant command `mfa-reset` with the username (audited on the hosting service and on the
team server as `auth.mfa_reset`), and tells the person to open the admin pages, where the setup starts again. The
team's other owners and admins are told by the server.

Refuse, and record why, when any step fails or the request asks for anything else at the same time (a new e-mail, a
password, an ownership change).
