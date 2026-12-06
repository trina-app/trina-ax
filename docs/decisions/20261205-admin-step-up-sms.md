# Text-message codes are a third step-up method for owners and admins on hosted servers only

- Date: 2026-12-05
- Status: accepted
- Supersedes: none (adds to [20261205-admin-step-up-mfa](20261205-admin-step-up-mfa.md), which named SMS "phase 1b")
- Branch: plan/admin-step-up-sms (plan [20261205-1319-admin-step-up-sms](../AGENTS/plan/20261205-1319-admin-step-up-sms.md);
  owner decisions of 2026-12-05)

- **Ask:** owners and admins without an authenticator app or a Google account need another way to pass the admin
  step-up.
- **Rule:** on a **hosted** server, an owner or admin may add "Text message" next to Google 2-Step Verification and the
  authenticator app. Members see nothing new. A self-installed server gets nothing from Trina: no SMS method and no
  call to the hosting service (enrol and send answer `404 sms_unavailable`).
  - The team server makes the code (`crypto.randomInt`, 6 digits, 10 minutes, single use, only a hash kept), bound to
    its purpose (`enrol` or `step_up`) and to the sign-in that asked; only the person's newest live code counts. Wrong
    codes share the authenticator's counters and locks. A team server sends at most 1 a minute, 5 an hour and 10 a day
    per person; the hosting service has its own per-team, per-number and global caps.
  - **Provider keys live only on the hosting service** (control plane). The team server calls it with the Drive
    broker's signed channel (`shared/src/cloud-protocol/sms.ts`, MIT): `POST /api/sms/v1/send` and
    `POST /api/sms/v1/available`, only from a hosted team's primary tenant key. The hosting service renders one fixed
    text around the code and sends it through AWS End User Messaging SMS (Seoul), Plivo only as the fallback. **It
    holds the number and the rendered text (with the code) sealed, briefly**, for that fallback resend: until the send
    is final or the code expires (10 minutes), swept every 2 minutes. There is no status call: the team server never
    learns delivery results; the screen offers "Didn't get it?" after 30 s.
  - Korea (`+82 10…`) only at launch; other countries one by one after their own delivery test.
  - The number is sealed with the server's credentials key, shown only as its last 4 digits, never logged or audited
    (the audit has the country). Adding, changing or removing it needs a step-up with a method the person has (the
    first method ever: the password, trust on first use) and tells the person and the owners in Activity.
  - A confirmed number counts as the person's method **even when texts are paused** (the hosting service off, an
    older one, or the server no longer hosted), so `CP_SMS=off` never drops SMS-only admins into trust on first use;
    they step up with a recovery code or Google. Removing it is refused when no other method remains.
  - Trusted devices: the number's method id joins the device binding only while a confirmed number exists, so people
    without one keep their devices through the upgrade; changing or removing the number ends its devices.
  - `mfa-reset`, demotion to member and account deletion remove the number and its send rows.
- **Why SMS at all, and why it is safe enough:** NIST SP 800-63B classes SMS as a *restricted* authenticator, allowed
  when a non-restricted alternative is offered, the risk is told, and there is a way to move on. The authenticator app
  and Google 2-Step Verification are always offered and offered first; Settings and the enrolment say "Text messages can
  be intercepted. An authenticator app or Google 2-Step Verification is safer."; SMS is opt-in, never the default, and
  can be switched off fleet-wide without a lockout. OWASP ASVS 4.0.3 V2.7 is met as `docs/CASA-ADMIN-MFA.md` says.
- **Left out:** SMS for self-hosted servers or for members, sign-in codes, a delivery status on screen, voice calls,
  WhatsApp or Kakao, US and Canada (sender registration), a number-type library. The team server has no mail sender of
  its own: "told" means the Activity notice (`signin_sms_added | changed | removed`) to the person and the owners.
- **Tests:** `tests/unit/a-admin-step-up-sms.test.ts`, `tests/unit/cloud-protocol-sms.test.ts`,
  `tests/security/step-up-sms.test.ts`, `web/test/unit/step-up-sms.test.tsx`, `web/test/e2e/two-step-sms.spec.ts`.
- **Version impact:** minor, part of 0.39.0 (ships with phase 1; hidden while the hosting service says off): a new, visible method on the step-up screen and the methods page.
