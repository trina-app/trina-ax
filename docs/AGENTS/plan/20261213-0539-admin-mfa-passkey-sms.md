# Admin two-step verification: asked before admin work, with a passkey or a text message

- Date (UTC): 2026-12-13 05:39
- Branch: `feat/admin-mfa-passkey-sms` (this plan only; the build is split into the PRs in "PR split")
- Status: done (the build; the switches and store steps under "Result" are still open)
- Where: server (`server/src/auth`, the route gate, migrations), shared (contract, `cloud-protocol`), web
  (`web/src/components/stepup`, Settings › Two-step verification, Admin), desktop (Electron WebAuthn set-up), mobile
  (native passkey bridge), six languages. The hosting service's part (customer console, SMS sending) is a separate
  trina-cloud plan: `docs/AGENTS/plan/20261213-0542-admin-mfa-passkey-sms.md` in that repo. Why: the step-up, its
  methods and the admin pages live here (docs/REPOSITORY-RULES.md); provider keys stay on the hosting service.
- Version impact: **minor**. A new visible method (passkey), the step-up asked again before Admin on hosted servers
  (a visible behaviour change), one additive migration. Nothing an installed team must do.
- Builds on: [20261205-admin-step-up-mfa](../../decisions/20261205-admin-step-up-mfa.md) (the "administrative
  interface" rule, methods, trusted devices, locks), [20261205-admin-step-up-sms](../../decisions/20261205-admin-step-up-sms.md)
  (text-message codes), [20261207-step-up-google-data-only](../../decisions/20261207-step-up-google-data-only.md) and
  [20261207-step-up-off-for-launch](../../decisions/20261207-step-up-off-for-launch.md) (both superseded by this plan
  for hosted servers).

## Goal

CASA 3.3.1 asks that MFA be enforced for every administrative account, and the tester named the team server's
administration pages, including owner and admin accounts. Today the step-up is off on every server (#1228), so the
answer we gave is untrue.

The owner chose design B on 2026-12-13. This plan does not reopen it:

- Only owners and admins are asked. Members are never asked.
- Nothing is asked at sign-in, sign-up, the first team set-up or the Welcome. Connecting the team's AI is exempt. The
  12-07 complaint (a prompt during sign-up) must not come back.
- An owner or admin is asked **when they enter admin settings** (owner, 2026-12-13: "그냥 관리자가 관리 설정
  들어갈때 물어보면되는거 아니야?"): opening Admin. An admin action reached from elsewhere (a chat tool that manages a
  project, the team Google data endpoints) asks with the same card, because the server guards the work, not only the
  page. After one check the device is trusted for a fixed 30 days.
- Methods: a **passkey** (Touch ID, Face ID, Windows Hello, a phone or a security key) is the first choice. A **text
  message code** is the second, shown with equal weight, because it is the easiest for non-developers (owner: "문자
  인증 옵션을 주면 ㄹㅇ 쉬울듯.. 그래도 문자를 넣자"). The authenticator app and Google 2-Step Verification, both
  already built, stay as "Other ways". Recovery codes stay.
- It works the same in the browser, the desktop app (Mac, Windows, Linux) and the phone app.

What the person sees, the first time: they open Admin, and one card says "Confirm it's you before changing team
settings. You do this once on this device." with two buttons, **Use a passkey** and **Text me a code**, and a small
"Other ways" link. After one of them, the ten recovery codes are shown once, and the Admin page opens. Next time on
that device: nothing, for 30 days.

## What exists and is reused (origin/dev 64e0683d6b)

- **The gate.** `server/src/http/route.ts` `enforceAuth` answers `403` `params.reason: step_up_required`; the step-up
  state is `sessions.mfa_at`; one check `canManage` / `sessionCanManage` / principal `manage`
  (`server/src/auth/mfa.ts`, `auth/manage-context.ts`). The 0.39.0 "administrative interface" rule (every contract
  endpoint with auth `admin`, `admin-reauth`, `owner`, `owner-reauth`, plus in-process management) and the owner
  set-up window (`stepUp: 'setup'`, `welcome-open.ts`) are in git history (#1094/#1113, removed by #1214). The test
  that fails on a raw `role === 'owner' | 'admin'` check outside a pinned list is still there.
- **The switch.** `server/src/auth/step-up-off.ts`: `MYCEL_ADMIN_STEP_UP=on` turns the step-up on; off by default
  everywhere since #1228 (`mfaOff` in `auth/mfa.ts`).
- **Methods.** Authenticator (TOTP, RFC 6238) with ten single-use recovery codes; Google 2-Step Verification through
  the id_token `amr`/`auth_time` (web only: `canGoogleCheck()` is false in the apps); text-message codes on hosted
  servers (#1103, `server/src/auth/sms.ts`, `shared/src/cloud-protocol/sms.ts`, the hosting service sends; hidden while
  it answers `available: { on: false }`). Per-sign-in, per-person and per-network wrong-code limits; the owner's
  "Reset two-step verification"; the operators' two-person `mfa-reset` (`mycel-ctl mfa-reset`, trina-cloud #237).
- **Trusted device.** `__Host-mfa_device` (HttpOnly, Secure, SameSite=Lax, 32 random bytes, SHA-256 stored, bound
  to the person's password hash, authenticator and linked Google account, slides 30 days, ends on password change,
  factor reset, role change, "Sign out of all devices", "Forget trusted devices").
- **UI.** `web/src/components/stepup/` (`StepUp.tsx` with `Setup` and `Confirm`, `StepUpDialog.tsx`, `Sms.tsx`,
  `AuthenticatorSetup.tsx`), Settings › Two-step verification (`settings/TwoStepSignIn.tsx`), Admin › Members method
  column and reset.
- **Audit.** `auth.mfa_*` rows and Activity notices (`signin_sms_added | changed | removed`, authenticator added,
  reset); `docs/CASA-ADMIN-MFA.md`, `docs/MFA-RESET.md`.
- **Nothing for passkeys yet**: no WebAuthn code in server, web, desktop or mobile. The 12-05 decision said "passkeys
  never"; this plan supersedes that line (new decision file, below).

## Design

### 1. Who is asked, and where (team server)

The 0.39.0 "administrative interface" rule comes back, with the 12-07 onboarding fixes kept:

- **Asks:** every contract endpoint with auth `admin`, `admin-reauth`, `owner` or `owner-reauth`
  (`server/src/http/route.ts` `enforceAuth`; the 0.39.0 version is `git show v0.39.0:server/src/http/route.ts`
  `stepUpSkipped`); in-process management, by making `canManage` (`auth/mfa.ts`, role-only since #1214) require
  `!stepUpNeeded` again (`canManage`/`isManager`: project members or folders of someone else's project, managed folder move or
  delete, team connection changes, team skill apply/approve, guest gets the team's AI, the owner's system jobs); the 16
  `google-data` endpoints and `transferOwnership` when it ends a team Google connection; the 3 `method` endpoints and an
  owner's or admin's password change (unchanged).
- **Never asks:** sign-in (password, Google, app sign-in), sign-up and team creation, members, an admin's own data
  reach (their files, their chats, what Trina AI sees for them), a person's own connectors, scheduled runs, Slack.
- **Owner set-up window** (from 0.39.0, kept but narrower): for the owner only, while the Welcome is neither finished
  nor dismissed, the team is under 7 days old and the owner has no method, the Welcome's own pinned endpoints answer
  without a step-up (`stepUp: 'setup'`). After the Welcome ends there is a one-hour read-only "done" window until the
  end screen is seen. Review fix: an attacker with the owner's password could simply never finish the Welcome, so PR 2
  re-pins the list to what the Welcome UI really calls, each limited as in the 0.39.0 batch (team group adds only,
  the team link scope, `updateSettings` only `recommendedTools`, invites, the reads the Welcome shows). Everything else
  0.39.0 had as `setup` (general `settings`, budgets, `convertGuest`, `revokeInvite`, `updateEngines`, ...) asks. A unit
  test pins the exact list, and the CASA reply names it.
- **Connecting the team's AI is exempt** (owner rule), narrowly: the six credential endpoints that were `setup` in
  0.39.0 (`createCredential`, `checkCredential`, `startCredentialLogin`, `getCredentialLogin`, `cancelCredentialLogin`,
  `submitCredentialLoginCode`) get `stepUp: 'exempt-ai'`, which answers without a step-up **only** while the team has
  no working AI connection (the first connection), or to sign an existing connection in again (same credential, its
  `assignments`, `priority` and `moveFrom` unchanged). Review fix: otherwise an admin who has not confirmed could add
  their own key at top priority for everyone and route every member's chats, including the Google data the AI reads,
  through an account they control. So a second connection, or any change to who uses a connection or its order, asks.
  This is the `firstOnly` rule of `routes/credentials.ts`, kept for every owner and admin, not only in the window.
  Listed in the CASA reply as a named exception, with the reason (no access to Google user data or accounts).
- **Read-only "member view"** (`stepUp: 'member-view'`, from 0.39.0): the few reads ordinary screens make (groups
  list, skill changes, the office update banner, the pack catalog) answer what a member would see instead of 403, so no
  ordinary screen pops the dialog. The 0.39.0 `stepUp: 'own'` tag comes back too: admin-auth endpoints that serve the
  admin's own data answer as they do for anyone.
- **Where the dialog shows:** opening Admin shows the card in place of the page (not a modal on top of a half-loaded
  page). An admin action outside Admin (e.g. a chat tool that manages a project) that gets `step_up_required` opens
  the same card as a dialog. AI tool calls that need managing and have no stepped-up sign-in answer the AI with "an
  owner or admin must confirm in the app first"; they never send a text message on their own.

### 2. On by default on hosted servers, off switch for self-installs

- Hosted (`isHosted(cfg)`): always on. `MYCEL_ADMIN_STEP_UP` is ignored there (logged at start-up), so the hosting
  service does not need to set anything and no hosted server can drift to off. This replaces "the hosting service sets
  `on` per server" from 12-07: one less moving part, and it cannot be forgotten on a new host or template.
- Self-installed **that uses a Trina broker** (`trinaBrokerReason(cfg)` is `google_broker` or `slack_broker`: it
  reaches Google data through our verified client, so it is in our CASA scope): on by default. Review fix. Its operator
  may now set `MYCEL_ADMIN_STEP_UP=off` (owner: self-installs keep their off switch), which the 12-05 decision ignored
  on broker servers. This is a change, superseded in the decision file: such a server is the operator's own, and the
  CASA reply covers the hosted servers and the default. The start-up line and Admin › Sign-in methods say so.
- Other self-installs: off by default, `MYCEL_ADMIN_STEP_UP=on` turns it on (unchanged). The text-message method needs the
  hosting service, so a self-install has passkey, authenticator and Google (if its client sends `amr`).
- `demo` and dev servers: unchanged (off).
- Why not "the hosting service sets `on`": the 12-07 decision assumed that, but no mechanism exists. `mycel-enroll`
  writes four env keys only, every other env line has its own tenant command (`error-reports-set`, `mail-in-set`), and
  `plan.json` has no auth field. Keying on `isHosted` needs nothing on the hosting service and cannot drift.
- Rollback: a patch release (the step-up is the CASA claim, so only on the owner's order). No hosted off switch is
  added; if one is ever needed, it follows the `error-reports-set` tenant-command pattern. Text messages alone can be
  paused on the hosting service (its `available` answer, or the budget kill switch) without locking anyone out
  (below).

### 3. Methods and their order

The set-up card shows, in this order:

1. **Use a passkey** (primary). Shown when `PublicKeyCredential` exists and
   `isUserVerifyingPlatformAuthenticatorAvailable()` is true, or a cross-device passkey (hybrid, a phone) is possible.
2. **Text me a code** (same size and weight, for **every** team, Korean or not; owner 2026-12-13: "해외팀도 같은
   방식으로해"). Hosted servers only, while the hosting service says texts are on. The text is sent by **Google
   (Firebase Authentication / Identity Platform phone verification) for every country, Korea included** (owner:
   "한국도 그냥 firebase 로 다 하는게 어때? 안 섞이게"); section 6 and the trina-cloud plan §4–5. Which countries can
   get a text is the hosting service's list (`available` already answers `{ on, countries }`): **every region Firebase
   supports at launch** (owner 2026-12-13; the send gate and the daily cap guard the cost), not a tested batch.
   **China (+86)** only if a real test delivers. A
   number from a country not on
   the list gets, right after it is typed: "We can't text this number yet. Use a passkey or an authenticator app
   instead." (ko: "이 번호로는 아직 문자를 보낼 수 없어요. 패스키나 인증 앱을 써 주세요."), with those two buttons,
   the authenticator app first.
3. "Other ways" (a link that opens a short list): authenticator app; Confirm with Google (browser only, as today).

For a **+86 number**, or any number the hosting service cannot text, the card shows the **authenticator app first**,
then the passkey (owner 2026-12-13: Chinese Android phones often lack Google services, so a phone passkey may not
work there).

If the device has no passkey support (Linux desktop without a security key, an Intel Mac without Touch ID, an old
phone), the passkey button is not shown and the second method is the first button. A person who has both sees the one they used last first ("Try another
way" lists the rest), as today.

Every first method also makes the ten recovery codes (as today), shown once with "Save" and "I saved them".

### 4. Passkey (WebAuthn) on the team server

- **Relying party:** the team server's own host (`rp.id` = the team's hostname, e.g. `acme.trina.app`), never the
  parent `trina.app`. One team's passkey can never be asked for by another team's server. `rp.name` = the team name.
- **Registration:** `residentKey: 'preferred'`, `userVerification: 'required'`, `attestation: 'none'`,
  algorithms ES256 and RS256, `excludeCredentials` = the person's passkeys. `user.id` = a random 32-byte handle per
  person (not the user id), `user.name` = the person's e-mail or username.
- **Assertion:** `allowCredentials` = the person's credentials (we already know the signed-in person, so no
  discoverable-credential sign-in is needed), `userVerification: 'required'`, challenge 32 random bytes, single use,
  bound to the session, 5 minutes. Verify origin = the team's origin, `rpIdHash`, UP and UV flags, the signature, and
  the sign counter (a counter that goes backwards when both are non-zero marks the credential `suspect`, refuses it, and
  tells the person and the owners).
- **Library:** `@simplewebauthn/server` (MIT, maintained, no native code) on the server, the browser's own
  `navigator.credentials` in the web app (no client library needed). The new dependency is listed in NOTICE.
- **Storage:** migration `145_a_webauthn.sql` (auth is component A, 101-144 used; check the highest A number on
  `dev` again when the PR is made): `user_webauthn` (id, user_id, credential_id unique, public_key, sign_count, transports, aaguid, backed_up,
  name, created_at, last_used_at, suspect_at). The person names it ("MacBook Touch ID" is suggested from the AAGUID and
  user agent). Rows are not secret, but they are bound to the person: `mfa-reset`, demotion to member and account
  deletion remove them.
- **Counts as a method:** `methodsOf` gains `passkey`; `hasStepUpMethod` includes it. A passkey step-up trusts the
  device like an authenticator code does; the device records the passkey that trusted it (section 7), so removing that
  passkey ends the devices it trusted.
- **Adding or removing a passkey** is a `method` endpoint: it needs a step-up with a method the person has (the first
  method ever: the password again, trust on first use, as today).
- **Errors in plain words:** "This device didn't confirm. Try again, or text me a code instead." Cancelling the OS
  sheet is not a wrong try and does not count toward the lock.

### 5. Passkeys in the desktop app and the phone app (parity)

The desktop app loads the team at its real `https://` origin (`app-window.ts` `loadURL(origin + path)`), so WebAuthn
runs in the renderer with the right origin.

- **Windows:** Chromium calls Windows Hello (`webauthn.dll`) directly. Expected to work as in Chrome. Must be proven on
  the Windows QA PC.
- **Mac:** Electron needs `app.configureWebAuthn()` (Touch ID, keys kept in the login keychain, device-bound, not
  synced through iCloud Keychain) called first inside `whenReady()`, plus the keychain access group in the signed
  app's entitlements. Electron 44.11.6 is new enough. It needs Apple silicon or a T2 chip: older Intel Macs fall back
  to the second method. Credentials are kept per session partition, so PR 5 checks that the team partition
  (`partitionFor(id,'app')`) stays the same across app updates and sign-outs. A passkey made in the app is a separate passkey from the one in
  Safari or Chrome: the app adds its own the first time, and the list in Settings names both.
- **Linux:** no platform authenticator. A USB security key works; a phone passkey (hybrid, QR) is not promised. So on
  Linux the card opens on **Text me a code** and shows "Use a passkey" only if a key is detected.
- **Phone app** (Expo, `react-native-webview` 14, loads the team's https origin):
  - **iOS:** WKWebView supports passkeys (iOS 16+) for domains in the app's `webcredentials` entitlement, so the web
    page's own `navigator.credentials` may work with no native module. Needs `webcredentials:*.trina.app` next to the
    existing single `applinks:` entry in `mobile/app.config.ts`, and `webcredentials.apps` in the AASA the team server
    already serves (`server/src/routes/app-links.ts`, contents from `shared/src/app-links.ts`). PR 6 first proves that
    Apple's CDN resolves the wildcard for a team host created after the app was installed; if not, a native module
    (`ASAuthorizationPlatformPublicKeyCredentialProvider`) through the WebView bridge.
  - **Android:** Android WebView gives passkeys to pages only through androidx.webkit `setWebAuthenticationSupport`,
    which `react-native-webview` does not expose. Preferred: a small Expo config plugin / native patch that turns it on
    for the team WebView (the page then keeps its web origin). Fallback: a native Credential Manager module through the
    bridge; its assertions carry `origin = android:apk-key-hash:<our signing cert>`, so the server then also accepts
    exactly that origin for the team's RP ID. Both need `delegate_permission/common.get_login_creds` added to the
    `assetlinks.json` the team server already serves.
  - A self-installed team on its own domain cannot be listed in the app's entitlement, so in the phone app it shows
    "Text me a code" / authenticator only. Said in Settings, not hidden.
  Until the mobile PR ships, the phone app hides "Use a passkey" (detected through the bridge version) and opens on
  "Text me a code". The step-up itself already works in the phone app today with TOTP and SMS.
- **Same flow everywhere:** the same card, the same two buttons, the same number of taps. Only the OS sheet differs.

### 6. Text-message check through Google (replaces the #1103 send path)

The #1103 method stays (the sealed number in `mfa_sms`, last 4 shown, Activity notices, "a confirmed number counts as
a method", removal rules). What changes is who sends and checks the code:

- **Google sends and checks it, through the hosting service's page** (details and the security reasoning in the
  trina-cloud plan §4). The team page opens `https://account.trina.app/phone-check?for=<team host>` in an iframe
  (Firebase authorized domains are host names, so team hosts cannot run Firebase themselves). After load it sends a
  **ticket** by `postMessage` (never in the URL): signed by the team server with its tenant key (the channel #1103
  already uses), naming the team origin, a random nonce, the sign-in's hash and a 5-minute expiry. The page runs
  Google's phone verification (invisible reCAPTCHA, the person's language, a picker of the allowed countries plus
  "Other country"); Google sends only what the hosting service's `beforeSmsSent` function allows.
- **The hosting service verifies Google's token once** (so a token leaked on one team cannot be replayed on another
  team or the console) and keeps the result under the ticket's nonce. The page `postMessage`s only "done" to the
  ticket's origin; the team page checks `event.origin === 'https://account.trina.app'` and `event.source`, and tells
  its server. The team server fetches the result over its signed channel (`POST /api/sms/v1/phone-check-result
  { nonce }`), checks the nonce is one it issued to this sign-in, compares the keyed number hash with the person's
  stored number (step-up) or the number being added (enrolment), and deletes the ticket.
- **Opening the frame:** today the team app's CSP has `frame-src 'self'; child-src 'self'`
  (`server/src/routes/web-static.ts`) and the desktop app's `guardAppView` blocks subframes of other origins
  (`desktop/src/main/security.ts`, `will-frame-navigate`). PR 3b allows `https://account.trina.app` in the team CSP
  (the reCAPTCHA frames sit inside that frame, so the team CSP does not need their hosts), and in the desktop guard,
  which sees nested frames, also Google's reCAPTCHA hosts (`https://www.google.com/recaptcha/`,
  `https://www.gstatic.com/recaptcha/`), subframes only; plus the phone app's WebView navigation rules, with a packaged desktop e2e. Hosted teams on a custom domain (if
  any) work the same: `for` names their host.
- **Removed:** the team server's own code (`crypto.randomInt`, hash, `mfa_sms_codes` rows) and the
  `POST /api/sms/v1/send` call; `SMS_KR_MOBILE` goes (Google and the allow list decide which numbers work). The
  protocol change is additive and merges here first (MIT contract, then vendored by trina-cloud PR 4): `available`
  gains `phoneCheck: { url }`, and a new `phone-check-result` call; an older hosting service without them means
  texts are paused. The team server caches `available` for 10 minutes (was one hour).
- A text check, like an authenticator code, trusts the device; a recovery code never does (unchanged).
- Shown with equal weight to the passkey. The NIST "restricted authenticator" note stays, one short line in Settings.
- Our own limits stay for the honest path (per person 1 check a minute, 5 an hour, 10 a day; failed checks share the
  step-up locks). The real spend and toll-fraud guards are on Google's side and the hosting service's (region allow
  list, reCAPTCHA SMS defense, App Check, budget kill switch): trina-cloud plan §5.
- The text is Google's own fixed wording in the person's language; we cannot change it.
- Electron: the iframe runs in the team page at its https origin, as in Chrome. The phone app: PR 6 tests the iframe
  in WKWebView and Android WebView; if reCAPTCHA fails there, the app opens the same page in the system browser sheet
  and passes the token back through the app link.
- Texts turned off on the hosting service never lock anyone out: a confirmed number still counts as a method, the card says "Text messages are
  paused. Use a passkey or a recovery code.", and Settings lets them add a passkey with a recovery code.

### 7. Trusted device: 30 days

`__Host-mfa_device` (table `mfa_trusted_devices`, `deviceBound` in `auth/mfa.ts`), ends on the events listed above.
Changes:

- **Fixed 30 days from the factor check**, no longer sliding (review fix: a sliding trust never ends for an active
  admin, and assessors expect a fixed lifetime; the owner's rule is "trusted device 30 days"). Supersedes the 12-05
  "slides" line. Cost: one passkey tap or code a month per device.
- **Each device records the method that trusted it** (new column `method_id` in the migration of PR 4). Removing that
  method ends the device; the password, reset, role and sign-out-all events end all devices as today. Adding a method
  ends nothing (review fix: hashing the full set of methods would re-prompt everywhere when someone adds a second
  passkey). This is a change: today the binding includes the authenticator's enable time and the text-message
  number's id, so adding a number ends a person's devices. The existing `bound` hash keeps the password hash and linked Google account.

- "Trust this device" is the default and has no checkbox, except the existing "This is a shared computer" box (no
  trust) which stays on the card.
- The desktop app and the phone app keep their own cookie jar, so each is its own device. The Settings list shows
  "Trina app on Mac", "Chrome on Windows", etc. from the user agent.

### 8. Recovery

In order:
1. **A recovery code** (ten, single use, shown once at the first method; "Make new codes" in Settings needs a step-up).
   Works while locked.
2. **Another method** the person has (a second passkey, the number, the authenticator).
3. **Another owner** resets the person (Admin › Members › Reset two-step verification; owner only, never their own).
4. **Trina operations** for a sole owner: the two-operator `mfa-reset` with the identity check in
   `docs/MFA-RESET.md` (hosting service ops console, trina-cloud #237, live since 12-06; it already mails the team's
   account owners).

After any reset the person's next Admin visit runs the first set-up again. The person and the owners get an Activity
notice; on the operator path the account owners also get the hosting service's `mfa_reset` mail.

Settings nudges once, after the first method: "Add a second way, in case you lose this device" (one line with "Add",
dismissable). Not a blocker.

### 9. Wording (six languages)

en is the source (`web/src/i18n/en.ts`), then ko, ja, es, zh, id. New strings only: the card title and lead, "Use a
passkey", "Text me a code", "Other ways", passkey errors, passkey names, the Linux/phone-app hints, the second-way
nudge. Plain words, no "WebAuthn", "FIDO", "TOTP" in the UI. "Passkey" is the word Apple, Google and Microsoft use in
each language (ko 패스키, ja パスキー, es llave de acceso, zh 通行密钥, id kunci sandi). Korean: "문자로 받기" for the
SMS button. `bun run check:i18n`.

### 10. Audit

The existing rows stay (`audit_log`, `server/src/admin/audit.ts`): `auth.mfa_verified` with `method`, `auth.mfa_failed`,
`auth.mfa_locked`, `auth.mfa_trusted_device_added | _used`, `auth.mfa_enrolled`, `auth.mfa_removed`,
`auth.mfa_recovery_renewed`, `auth.mfa_sms_*`, `auth.mfa_reset`. New: `method: 'passkey'` on `auth.mfa_verified`, and
`auth.mfa_passkey_added | _removed | _suspect` (with the passkey's name, never the credential id in full), labels in
`web/src/i18n/*.ts`. Activity shows added/removed/reset to the person and the owners
(the 12-06 follow-up: the reset label names the target). Phone numbers are never logged; the country is.

## PR split (in order)

| # | PR | Where | Size | Depends |
|---|---|---|---|---|
| 1 | This plan + the decision file `docs/decisions/20261213-admin-mfa-passkey-sms.md` (supersedes the two 12-07 decisions for hosted servers and "passkeys never") | docs | 0.5 h (this PR) | none |
| 2 | **Gate back on hosted** (behind a build flag until PRs 3 and 4 are merged; 2–4 ship in one release, so hosted admins never meet the old authenticator-first card). Hosted always on; restore the "administrative interface" tags, the owner set-up window and member view from 0.39.0 (revert parts of #1214 and #1228, keep the 12-07 Welcome fixes); `exempt-ai` tag; contract walk test; signup → Welcome → AI → Admin test with no prompt until Admin | server, shared, web | 1 day | 1 |
| 3 | **New first card.** Passkey/SMS equal buttons, "Other ways", order rules, shared-computer box; SMS first where no passkey; text and i18n | web, 6 languages | 1 day | 2 (can start in parallel behind a flag) |
| 3b | **Text check through Google**: contract (`available.phoneCheck`, `phone-check-result`; merges before trina-cloud PR 4), the iframe with `for` + ticket by postMessage, origin checks, the result fetch and number-hash compare, CSP `frame-src` and desktop `guardAppView` / phone WebView rules for account.trina.app and reCAPTCHA (subframes only, packaged desktop e2e), remove the own-code send path and `SMS_KR_MOBILE`, the "can't text this number yet" message, six languages | server, shared, web, desktop, mobile | 1.5 days | 3 |
| 4 | **Passkey on the server and web.** Migration, `@simplewebauthn/server`, register/assert endpoints (`method` tagged), device binding, Settings list (name, last used, remove), audit | server, shared, web | 1.5 days | 2 |
| 5 | **Desktop.** `app.configureWebAuthn()` in `whenReady`; `hardenAppSession` (`desktop/src/main/security.ts`) must not block WebAuthn for the team origin; Mac entitlement, signed-build check on Mac, Windows QA PC, Linux falls back to SMS | desktop | 0.5–1 day (incl. real runs) | 4 |
| 6 | **Phone app.** Native passkey module + WebView bridge; team server serves AASA and assetlinks; app entitlement; store build | mobile, server | 2 days + store review | 4 |
| 7 | **Docs and CASA.** `docs/CASA-ADMIN-MFA.md`, `docs/MFA-RESET.md`, `changes/admin-mfa-passkey-sms.md` (`docs/CONNECTIONS.md` "Google and two-step" is updated in PR 2, the PR that changes the surface) | docs | 0.5 day | 2–5 |

PR 2 + 3 + 3b + 4 + 5 + 7 are enough for CASA (web and desktop). PR 6 may follow; until then the phone app uses SMS or the
authenticator, which already works there. Total about 10–12 developer days plus review (review fix: real runs on Mac,
Windows and Linux, the Mac entitlement and the phone work take longer than the code), with the trina-cloud PRs in
parallel. CASA needs only PRs 1–5 (with 3b) and 7 (about 6 days).

## Decisions

New: `docs/decisions/20261213-admin-mfa-passkey-sms.md`. Supersedes, for hosted servers,
[20261207-step-up-google-data-only](../../decisions/20261207-step-up-google-data-only.md) and
[20261207-step-up-off-for-launch](../../decisions/20261207-step-up-off-for-launch.md); restores the rule of
[20261205-admin-step-up-mfa](../../decisions/20261205-admin-step-up-mfa.md) with the changes above; replaces its line
"e-mail codes and passkeys never" with "passkeys first, e-mail codes never". It also replaces the 12-05 sliding trusted device with a fixed 30 days, narrows the
owner set-up window and the AI-connection exemption (section 1), and turns the step-up on by default for
self-installs that use a Trina broker (section 2).

The two 12-07 decisions stay `accepted` while the code still follows them (PR 2 keeps the new defaults behind
`ADMIN_STEP_UP_DEFAULTS_LIVE`); the PR that flips that flag sets their `Status:` to superseded, linking the new file.

## Risks

- **Prompt coming back during sign-up.** Covered by the set-up window, the `exempt-ai` tag and a test that walks a new
  owner from sign-up through the Welcome and the AI connection with zero `step_up_required`.
- **Same 30 days everywhere.** The console no longer re-asks after 10 minutes (owner, 2026-12-13); the same rule
  on both: one check on a device covers that place's admin settings for 30 days. They are separate cookies on separate
  hosts, so the team server and the console each ask once per device (trina-cloud plan §1, with the CASA 2.4.1
  argument).
- **More countries = more toll-fraud surface.** Google sends only what the hosting service's `beforeSmsSent` function
  allows (a live intent from our page, under the caps); plus the region allow list, reCAPTCHA SMS defense and a
  budget kill switch (trina-cloud plan §4–5).
- **Google holds the numbers briefly.** Each check makes a Firebase user for the number; the hosting service deletes
  them daily. The privacy text names Google as processor for numbers (trina-cloud PR 6).
- **Trust on first use.** Whoever has an admin's password before the admin set up a method can add their own passkey
  or number. Unchanged from 0.39.0: the owners and the person are told, the owner sees the method in Admin › Members
  and can reset it. Before this change the same person could do admin work with the password alone.
- **SMS is weaker** (SIM swap, interception). Accepted by the owner for ease; NIST allows it as a restricted
  authenticator when a non-restricted one is also offered (passkey, authenticator app); where a device cannot make a
  passkey, the authenticator stays one tap away under "Other ways". Never the only method we recommend.
- **Mac Electron passkeys** need the signed app's keychain entitlement; an unsigned dev build cannot test it. If
  `configureWebAuthn` misbehaves, the Mac app opens on "Text me a code" (feature-detected) and the passkey made in the
  browser still works on the web.
- **Migration number** collides easily: check `server/migrations/` on `dev` right before PR 4.
- **Old phone apps** with no bridge: they never see the passkey button; they keep SMS/authenticator.
- **Rollback:** the hosted step-up is the CASA claim, so turning it off is an owner decision and a patch release (no
  hosted off switch, section 2).

## Tests

- Unit: the contract walk (every `admin`/`owner` endpoint asks unless `setup`, `member-view`, `exempt-ai`); the
  raw-role guard; hosted ignores `MYCEL_ADMIN_STEP_UP=off`; self-install default off; WebAuthn register/assert with a
  software authenticator (`@simplewebauthn` test vectors): wrong origin, wrong rpId, replayed challenge, UV missing,
  counter going back; passkey removal ends its devices; `mfa-reset` removes passkeys.
- Security suite: `tests/security/step-up-*.test.ts` gains passkey cases; challenge reuse; another team's credential.
- Web unit: the first card's order (passkey support × SMS on/off × app kind), Linux and phone-app fallbacks.
- Web e2e: Chrome virtual authenticator (CDP `WebAuthn.addVirtualAuthenticator`) for set-up and step-up; the text check with
  Firebase test phone numbers (fictional, fixed codes, never in production) and unit tests of the result check (nonce not
  issued to this sign-in, wrong number hash, reused nonce, foreign origin in postMessage); a new owner's sign-up and Welcome with no
  prompt.
- Desktop e2e on Mac, Windows (QA PC) and Linux: the card, the passkey sheet (Mac/Windows, by hand once), SMS fallback.
- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`.

## CASA 3.3.1 evidence to capture afterwards (team server part)

On the hosted test team, from the release tag, with a test admin who has no method and whose owner finished the Welcome:

1. Sign in with the password: the app opens, nothing asked.
2. Open Admin: the "Confirm it's you" card instead of the page; the same call to `GET /api/admin/users` answers `403
   step_up_required` (DevTools Network).
3. First set-up with a passkey (Chrome on Mac, Touch ID sheet visible), then the recovery codes shown once.
4. Admin opens; `GET /api/admin/users` answers `200`.
5. A second browser: Admin asks again (trusted device is per device). The device cookie flags in DevTools.
6. Set-up with "Text me a code" on a second test admin (Korean test number, digits hidden in the shot), and the
   "can't text this number yet" message for a number from a country not on the list.
7. Wrong codes: the wait and the lock messages.
8. Owner: Admin › Members › Reset two-step verification; the audit rows `auth.mfa_verified` (`method: passkey`),
   `auth.mfa_passkey_added`, `auth.mfa_reset`.
9. A member opening the app and an admin's own files: nothing asked.
10. The new owner flow: sign-up → Welcome → connect AI with no prompt (to show the one exception is narrow).
11. The code: `enforceAuth`, the contract walk test run, hosted ignoring the off switch (`step-up-off.ts`).

## Result

Built in seven PRs into `dev`: #1465 (the gate, PR 2), #1466 (the card, PR 3), #1471 (the text check through
`account.trina.app/phone-check`, PR 3b), #1482 (passkeys, the fixed 30-day trusted device bound to its method, the
10-minute recent check before adding a way, and the defaults live: hosted always on, broker self-installs on unless
`MYCEL_ADMIN_STEP_UP=off`, other self-installs off unless `=on`; PR 4), #1477 (desktop, PR 5), #1478 (phone app, PR 6),
and this PR (docs, PR 7). On trina-cloud `dev`: #275 (the console's admin check, `CP_ADMIN_CHECK`, default off), #276
and #277 (the phone-check page), #278 (the budget switch). The console's passkeys (its plan PR 3) are not built yet.

What differs from the plan: Linux and, today, Windows never offer a passkey in the desktop app (PR 5 notes); the
Android app's answers carry the app's origin (PR 6 notes); `CASA-ADMIN-MFA.md` no longer holds the reply text (kept
outside the repo until it is sent); the changelog note is `changes/admin-mfa-final.md` (named after this branch), next
to the notes of PRs 4–6.

Still open after merge, in order:

- The release after 0.51.0 carries all of it to hosted teams; until then hosted teams run 0.51.0, where the step-up
  stays off.
- Texts stay off until that release reaches a hosted test team and a real-number check passes; then the hosting
  service's `CP_PHONE_CHECK=on` (trina-cloud `docs/phone-check.md`, "Turning it on").
- Mac Touch ID in the desktop app waits for the Developer ID provisioning profile and the walk in the PR 5 notes.
- iPhone passkeys wait for the trina.app root Worker upload and `IOS_WEBCREDENTIALS_LIVE`; both phone apps need a store
  build.
- The console's `CP_ADMIN_CHECK=on` (with `CP_ADMIN_CHECK_REASK=delete`) after its QA walk, with the owner's OK.
- The CASA evidence above, captured from the release tag.

Build notes so far:

- PR 2 (`feat/admin-mfa-gate`): the 0.39.0 rule is back behind `ADMIN_STEP_UP_DEFAULTS_LIVE` (false until the card
  ships). Three narrowings found while building: a **Claude** sign-in again asks (its token names no account, so it
  could swap the team's account; a ChatGPT one is compared before it is stored and stays exempt); the AI step's
  `updateCredentialSettings` is `exempt-ai` but only to turn shared subscriptions on before the first connection; the
  company card's `welcomeBrandPreview` (added after 0.39.0) joins the `setup` list. The `setup` list is otherwise what
  the Welcome calls today (a grep of `web/src/components/onboarding` and `pages/Welcome.tsx`); its writes keep their
  0.39.0 limits, and the window gives no more than trust on first use already does (an owner with no method may enrol
  one with the password).
- PR 3 (`feat/admin-mfa-card`): the first-time card (`lib/stepUp.ts` `firstWays`, `StepUp.tsx` `Setup`) with "Text me a
  code" or the authenticator app as buttons and "Other ways"; the "can't text this number" card with the app first. The
  passkey button is wired in the order rule but offered only once PR 4 brings the server's passkeys. No flag: the card
  shows only where the step-up is on.
  The can't-text line says "Use one of the ways below, or try another number" (texts stay under "Other ways" after a
  refusal); PR 4 wires the passkey button and may name the passkey there.
- PR 3b (`feat/admin-mfa-sms`): the phone check. The contract (`shared/src/cloud-protocol/sms.ts`) is the bytes of
  trina-cloud #272 (its vendored copy after the header line). The team server signs a ticket with the tenant key and
  keeps only the nonce's hash in a `mfa_sms_codes` row (the rows are the checks now: no migration), then
  `phone-check-result` once on `done`; `enrol/confirm` and the new `POST /api/me/mfa/sms/verify` take `{ nonce }`
  (`verifyMfa` no longer takes `method: 'sms'`). Texts are on only when `available` names a page at
  `https://account.trina.app` (the one origin the app's CSP, the desktop guard and the phone app let in as a frame,
  `shared/src/phone-check-frames.ts`); an older hosting service without `phoneCheck` means paused. The number is picked
  by country (`smsCountries` on `Me.session.stepUp`, the hosting service's list; `shared/src/phone-countries.ts` for the
  calling codes) plus "Other country" (the can't-text card at once). The frame's `closed` reasons map to the screen:
  `cant_text` → the can't-text card, `texts_off` → paused, `bad_ticket` → one fresh check, the rest → try again.
  Desktop: a packaged-guard run (`desktop/e2e/rtc-native.spec.ts`) loads the page and reCAPTCHA with the real
  `guardAppView` and refuses the rest. Phone app: the page and reCAPTCHA as child frames only (PR 6 still walks a
  real phone).
  Nothing changes until the hosting service is ready: today's `available` has no `phoneCheck`, so texts stay hidden on
  every team. To turn them on, in order (owner steps in the trina-cloud plan §4–5): the new GCP project with Identity
  Platform and its card, the region policy (every region but +86), the `beforeSmsSent` function, the budget (50 USD,
  alerts at 10/25/40, kill at 40), then the phone-check PR there, whose `available` answer adds `phoneCheck`. Team
  servers need no setting; they see it within 10 minutes.
- PR 4 (`feat/admin-mfa-passkey`): passkeys on the team server and the web app, and the switch. `@simplewebauthn/server`
  14.2.0 checks the answers (attestation `none` only, user verification required, ES256 and RS256); migration
  `145_a_webauthn.sql` adds `user_webauthn`, `webauthn_challenges`, `users.webauthn_handle` and
  `mfa_trusted_devices.method_id`. The relying party is the host of the request's Origin (already checked against the
  team's origins); an address (127.0.0.1) or plain http other than localhost has none, so passkeys are not offered
  there and the e2e runs at `http://localhost`. Each passkey keeps its `rp_id`: one made at another address of the team
  is listed ("made at another address") but not asked for. Challenges: one per sign-in and purpose, 5 minutes, single
  use, bound to the person, the sign-in, the origin. We check the counter ourselves: a counter that does not go up when
  either side is non-zero blocks that passkey (audit, notice to the person and the owners, its devices end); a blocked
  passkey still counts as a method, so nobody falls back to trust on first use. Trusted devices are now a fixed 30 days
  from the check (no sliding) and record their method (`totp`, `google`, `sms:<id>`, `passkey:<id>`); removing a way
  ends only its devices, and the binding of a new row includes the linked Google subject (older rows keep theirs). The
  first-time card's "Use a passkey" starts the OS sheet in that press (the password first when it is the first method);
  Settings lists passkeys with Remove. The desktop and phone apps report no passkey support until PRs 5 and 6, so they
  keep the other ways. The last commit flips `ADMIN_STEP_UP_DEFAULTS_LIVE` and marks the two 12-07 decisions superseded.
- PR 5 (`feat/admin-mfa-desktop`, based on PR 4's branch): the desktop app tells the team page through its bridge
  (`passkeys: 1`, `desktop/src/common/passkeys.ts`) that the system's own sheet answers `navigator.credentials` (Mac and
  Windows; not Linux, not the Mac App Store build). The page then offers a passkey only when
  `isUserVerifyingPlatformAuthenticatorAvailable()` is true, never on Chromium's "hybrid" answer (Electron has no QR or
  security-key PIN screen) (`web/src/lib/passkey.ts` `passkeyReach`). Mac: `app.configureWebAuthn` with the keychain
  group `YWW96288YY.com.treesoop.mycel.webauthn` first thing in `whenReady`; the team session answers
  `select-webauthn-account` (the team page's top frame for its own host only). `keychain-access-groups` is a restricted
  entitlement, so the Developer ID build adds it (`entitlements.mac.passkeys.plist`) only together with an embedded
  Developer ID provisioning profile (`MAC_DEVID_PROVISIONING_PROFILE`, secret `MAC_DEVELOPER_ID_PROFILE_BASE64`); without
  one the app is built as before and opens on the next way; `scripts/release/mac-app.ts` refuses either half alone.
  The team partition (`persist:team-<id>`, where the app's passkeys and the trusted-device cookie live) is cleared only
  when the team is removed, never on sign-out or update (unit-pinned).
  Found while building, changes to the plan: **Linux** never offers a passkey (the plan said "only if a key is
  detected"): Electron has no screen for a security key's PIN, which `userVerification: 'required'` needs. **Windows**:
  measured on the Windows QA PC (Windows 11, Electron 44.11.6, 2026-12-14), Electron answers
  `isUserVerifyingPlatformAuthenticatorAvailable()` false while headless Edge on the same PC says true, and a platform
  `create()` opens Windows' security window with only "iPhone, iPad, or Android device" and "Security key", no Windows
  Hello. So the Windows app opens on the next way today (no change needed when Electron reports Windows Hello). Mac
  Touch ID was not walked with a finger: the profile does not exist yet (an Apple Developer portal step), and an
  unsigned build reports no platform authenticator (checked in the real app, `desktop/e2e/passkeys.spec.ts`). The
  ceremony itself is covered by `desktop/e2e/rtc-native.spec.ts` (Chromium's virtual platform authenticator in a session
  with the team page's real rules: made and used for the team host with UV; an artifact frame refused).
  Touch ID is set up for the whole app (`app.configureWebAuthn` has no per-session switch), so in the signed build
  sites in the AI browser pane can make and use Touch ID passkeys too, in the pane's own partition: they never reach
  the team's passkeys (Electron keeps Touch ID credentials per session partition, and each is bound to its site), and
  each use needs the person's finger. `scripts/release/mac-app.ts` reads the embedded profile (`security cms -D`) and
  fails the release when it is expired, names another application-identifier than `YWW96288YY.com.treesoop.mycel`, or
  its keychain-access-groups do not allow `YWW96288YY.com.treesoop.mycel.webauthn` (`scripts/release/provision-profile.ts`,
  unit-tested with a sample plist).
  **Before the secret goes into the release workflow**, the first signed build with the profile is walked on a real
  Mac (an embedded profile changes how macOS checks the app's entitlements): the app starts; existing saved sign-ins
  (team pages, the keychain-kept settings) still work; Share → Trina AX still hands files over through the App Group;
  the app updates itself from the previous release to this one; then Touch ID makes and uses a passkey at Admin.
- PR 6 (`feat/admin-mfa-mobile`, on PR 4's tip): passkeys in the phone app. Plan before code:
  - A new optional bridge capability `passkey-v1` (`mobile/src/protocol.ts`). The page offers "Use a passkey" in the
    phone app only when the app lists it (`web/src/lib/passkey.ts`); an older app never does and keeps the other ways.
  - **Android:** a small Expo module (`mobile/modules/web-passkey`) turns on androidx.webkit
    `setWebAuthenticationSupport(..., WEB_AUTHENTICATION_SUPPORT_FOR_APP)` on the team WebView where
    `WebViewFeature.WEB_AUTHENTICATION` is supported (the app lists `passkey-v1` only then). The page keeps calling
    `navigator.credentials`; Credential Manager checks the app against the team host's `assetlinks.json`, which gains
    `delegate_permission/common.get_login_creds`. In this mode the answer's `clientDataJSON.origin` is the app's
    (`android:apk-key-hash:<our signing certificate>`), so the server also accepts exactly the origins of the
    certificates in `shared/src/app-links.ts`, for the RP id of the challenge (still the team's host).
  - **iPhone:** `webcredentials:*.<team domain>` next to `applinks:` in `mobile/app.config.ts`, and `webcredentials`
    in the AASA every team server serves (and the trina.app apex Worker, which answers for the wildcard: re-upload after
    merge). WKWebView then runs the page's own `navigator.credentials` (iOS 16+). The app lists `passkey-v1` only on
    iOS 16+ and for a team on the hosted domain (the entitlement cannot name a self-installed team's domain).
  - Tests: unit tests of the capability rule, the config, the two files, and the server accepting the app origin (and
    refusing another app's); a real-phone walk on the Android test phone against a local QA copy over https.
  Built as planned, with one finding from the phone: Android's WebView reads the WebAuthn setting when it makes a
  document, and the app's first page starts loading before the module can turn it on, so that page had no
  `navigator.credentials` (`PublicKeyCredential` undefined) until it was loaded again. The module now says how many
  WebViews it turned on (`turnedOn`), and the app reloads the page once when it did (once per WebView; later loads find
  it on). Walked on the Android test phone (Galaxy Note10, Android 12, WebView 158) with a neutral build
  (`app.teamax.mobile.dev`, debug key) against a copy of the local QA-Acme team over a quick tunnel, its
  `assetlinks.json` patched for that build only (never committed): sign-in asked nothing; Admin showed the card with
  **Use a passkey**; the password-first step, then Google Password Manager's "Create a passkey" sheet for the team
  (Credential Manager accepted the team host's `get_login_creds`); Cancel came back as "Didn't finish" and counted no
  wrong try. Not finished on the phone: the screen-lock step (only the owner can unlock the phone, and the passkey would
  go into the owner's own Google account), so the server's acceptance of the app origin is proven by the unit test with
  the software authenticator. The text check frame: the app lets `account.trina.app/phone-check` load as a child frame,
  but that page answers `frame-ancestors 'none'` and `X-Frame-Options: DENY` today, so it cannot be walked until the
  hosting service's phone-check PR lets team hosts frame it. iPhone: not walked (the `webcredentials` entitlement needs
  a build signed with the Apple team; the simulator cannot check Apple's CDN). After merge: upload the trina.app root
  Worker again with the new `apple-app-site-association` (`webcredentials`) and `assetlinks.json` (`get_login_creds`);
  a store build (Android and iPhone) is needed for people to get it.
  Review follow-up (2026-12-14): Android app mode labels the answer with the app's origin, not the page's, so the rp id
  must be the asking page's own host. The WebView enforces that: on the test phone, team A's page (one tunnel host)
  calling `navigator.credentials.get` and `.create` with team B's host as rp id (another QA copy on another tunnel host,
  both serving our assetlinks) failed with `SecurityError` within a second, before any system sheet. Chromium's message
  names the one way around it, the rp's `/.well-known/webauthn` (Related Origin Requests), so team servers now answer
  404 there. The iPhone does not offer `passkey-v1` until `IOS_WEBCREDENTIALS_LIVE` (`mobile/src/protocol.ts`) is
  turned on after the root Worker upload (`mobile/STORE-SUBMISSION.md`, the order there).
- PR 7 (`docs/admin-mfa-final`), plan before the docs: the people-facing help says what owners and admins see now.
  - Docs site (English, and the same section in ko, ja, zh, es, id): `use/settings-and-search.md` gains "Two-step
    verification" (who is asked and when, the ways to confirm, recovery codes, the 30-day trusted device and the
    shared-computer box, removing a way, what to do when every way is lost); `use/admin.md` says Admin asks first and
    links there; `operate/security.md` gains the admin check as a layer.
  - `docs/MFA-RESET.md`: a reset also removes passkeys and the number; what a person can remove themselves.
  - `docs/CASA-ADMIN-MFA.md`: the assessor material follows the code (passkeys, the phone check through
    `account.trina.app`, the fixed 30-day device bound to its method, the 10-minute recent check before adding a way,
    where it is on). The reply text itself is kept out of the repo until it is sent.
  - `docs/CONNECTIONS.md`: checked, already matches (PR 2 and PR 4 changed it).
  - `changes/admin-mfa-final.md`: the note no fragment has yet (the check is on for hosted teams and broker
    self-installs by default). Version impact: none (docs, and a note for the next release's minor change).
