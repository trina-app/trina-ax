# Owners and admins confirm with a passkey or a text message when they enter admin settings, on every hosted server

- Date: 2026-12-13
- Status: accepted
- Supersedes: [20261207-step-up-google-data-only](20261207-step-up-google-data-only.md) on every server where the
  step-up is on, and [20261207-step-up-off-for-launch](20261207-step-up-off-for-launch.md) (both once the new
  defaults are live, below); in [20261205-admin-step-up-mfa](20261205-admin-step-up-mfa.md), the line "e-mail codes
  and passkeys never", the sliding trusted device, the owner set-up window's list (including "team catalog pack installs are never setup") and "off is ignored on a server that
  uses a Trina broker"; in [20261205-admin-step-up-sms](20261205-admin-step-up-sms.md), who sends and checks the code,
  "Korea only at launch", the method order and "SMS is opt-in, never the default".
- Branch: feat/admin-mfa-passkey-sms (the owner, 2026-12-13, design B; CASA 3.3.1; plan
  [20261213-0539-admin-mfa-passkey-sms](../AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md))

- **Ask (owner, 2026-12-13):** CASA 3.3.1 needs MFA enforced for every administrative account, and the tester named the
  team server's administration pages. "그냥 관리자가 관리 설정 들어갈때 물어보면되는거 아니야?" (ask when an admin enters
  admin settings); "문자 인증 옵션을 주면 ㄹㅇ 쉬울듯.. 그래도 문자를 넣자" (add text messages); "해외팀도 같은
  방식으로해" and "한국도 그냥 firebase 로 다 하는게 어때? 안 섞이게" (the same text check for every country, through
  Google).
- **Rule:**
  - Only owners and admins are asked; members never. Nothing is asked at sign-in, sign-up (its payment step included),
    the first team set-up or the Welcome. Connecting the team's first AI, or signing a ChatGPT team connection in again
    to the same account (a Claude sign-in again asks: its token names no account), is the one exemption (`stepUp: 'exempt-ai'`); a second connection or a change to who uses one, or their order,
    asks.
  - Wherever the step-up is on (below), asked when an owner or admin enters admin settings (opening Admin shows the card instead of the page), and by the
    server on the work itself: the 0.39.0 "administrative interface" rule of
    [20261205-admin-step-up-mfa](20261205-admin-step-up-mfa.md) comes back (every contract endpoint with auth `admin`,
    `admin-reauth`, `owner` or `owner-reauth`, and in-process management through `canManage` / `isManager`), with the
    `member-view` and `own` tags and a narrower owner set-up window pinned to what the Welcome really calls.
  - On: always on hosted servers (`MYCEL_ADMIN_STEP_UP` is ignored there and logged); on by default on a self-install
    that uses a Trina broker (its operator may now set `MYCEL_ADMIN_STEP_UP=off`: owner, self-installs keep their off
    switch; the server is theirs, and our CASA answer covers hosted servers and the default); off by default on other
    self-installs (`MYCEL_ADMIN_STEP_UP=on` turns it on); off on demo and developer servers. These defaults go live with the new first card (a code flag,
    `ADMIN_STEP_UP_DEFAULTS_LIVE`); until then only `MYCEL_ADMIN_STEP_UP=on` turns the step-up on, and that PR also
    marks the two 12-07 files superseded.
  - Methods, in this order and with equal weight for the first two: **a passkey** (the team's own host is the relying
    party), **a text-message code** (hosted servers only, every country on the hosting service's list, sent and checked
    by Google Firebase Authentication / Identity Platform through `account.trina.app/phone-check`, every region Firebase
    supports at launch; China only after a real test text arrives). A device that cannot make a passkey opens on the
    text button; for a +86 number, or one the hosting service cannot text, the authenticator app comes first, then under "Other ways" the authenticator app and Confirm with Google. Ten recovery codes
    with the first method. E-mail codes never.
  - Trusted device: **a fixed 30 days** from the check, no longer sliding. Each device records the method that trusted
    it; removing that method ends it. The other end events stay.
- **Why:** the step-up is the CASA 3.3.1 answer, and it was off on every server. Asking at the admin settings door, and
  never during sign-up, keeps the 12-07 onboarding complaint away. A passkey is the strongest and quickest method; a text
  message is the easiest for non-developers, and NIST allows it as a restricted method when a non-restricted one is also
  offered (the passkey, or the authenticator app under "Other ways"). Keying "on" to `isHosted` needs nothing from the hosting service and cannot drift.
- **Left out:** a hosted off switch (turning it off is an owner decision and a patch release); passkey sign-in without a
  password; e-mail codes.
- **Version impact:** minor (a new method, the step-up back before Admin on hosted servers, an additive migration).
