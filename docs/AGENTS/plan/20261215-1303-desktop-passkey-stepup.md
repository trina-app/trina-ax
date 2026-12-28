# Step-up: no passkey sheet on a device that holds none of the person's passkeys

- Date (UTC): 2026-12-15 13:03
- Branch: `fix/desktop-passkey-stepup`
- Status: done (PR into dev)
- Where: web/src/lib (passkey.ts, stepUp.ts), web/src/components/stepup (Passkey.tsx, StepUp.tsx), web i18n (6
  languages), server/src/auth (mfa.ts, service.ts), shared/src/api/auth.ts (Me.session.stepUp.methods), tests.
  Why: the owner's QA on 2026-12-15 (MacBook, Trina AX 0.53.1, QA-Acme, qa-admin): a passkey added with Touch ID in
  the desktop app worked; a later step-up "패스키 사용" brought up Chromium's own "패스키 없음 — 이 기기에
  qa.trina.app의 패스키가 없습니다" sheet over our half-dimmed dialog with its button still spinning. "이거 UI 너무
  이상해 ;;", "이건 안되고".
- Version impact: patch (fixes the step-up screen; one optional field added to Me, older apps ignore it)

## What happened (evidence)

- qa.trina.app database (read-only): qa-admin has one passkey, rp_id `qa.trina.app`, transports `["internal"]`,
  backed_up 0 (device-bound), AAGUID b5397666-… (Chromium's own Touch ID authenticator), made 12:51:51Z in the session
  whose user agent is `TrinaAX/0.53.1 … Electron/44.11.6` (client `desktop`).
- The open assert challenge (12:54:56Z, never answered) belongs to ANOTHER session: client `web`, user agent
  `Chrome/158.0.0.0` with no Electron, signed in at 12:53:24Z. The sheet in the screenshots is Google Chrome's
  ("No passkeys" step, its Material sheet over the tab); Electron 44.11.6 ships no WebAuthn dialogs at all
  (shell/browser/webauthn has only the account-select delegate).
- Owner's MacBook: the app's qa partition (`Partitions/team-742b0cd84aa6855c/Preferences`) holds Electron's Touch ID
  metadata secret, written 12:51:51Z with the passkey, unchanged since. So the app's own store is fine.
- Cause: a Touch ID passkey made in the desktop app lives in the app's keychain group
  (`YWW96288YY.com.treesoop.mycel.webauthn`) under that team partition's secret (Electron `app.configureWebAuthn`:
  "device-bound, not synced via iCloud Keychain", "a per-session metadata secret so that credentials created in one
  partition are not visible to another"). Chrome on the same Mac cannot see it, by design. Our page still offered
  "패스키 사용" first because Chrome has a platform authenticator (`passkeySupported`), and called
  `navigator.credentials.get` with that one device-bound credential; Chrome, which holds none, showed its error sheet.
  After 닫기 the page gets NotAllowedError and said "끝나지 않았어요" (didn't finish), which is wrong too.

## Goal

The step-up never opens a system sheet that can only say "no passkey here". Where this device (this browser, this app)
cannot hold any of the person's passkeys, the screen opens on the next way and says so in one line, with "Try anyway"
for the rare case we guess wrong.

## Scope

In:

1. Server: `Me.session.stepUp.methods` gains `passkeySynced` (one of the person's live passkeys is kept by a password
   manager: iCloud Keychain, Google Password Manager) and `passkeyRoaming` (one can travel: a security key or a phone,
   transports other than `internal` only, or unknown transports). Optional; older servers send neither.
2. Web: a per-person list of passkey credential ids made or used in this browser or app (localStorage, which in the
   desktop app is per team partition, the same scope as Electron's Touch ID store). Added when a passkey is made
   (Settings, the first card) or used for a step-up.
3. `passkeyLikelyHere`: made or used here, or (a browser) synced or roaming, or (the phone app) synced; a device-bound
   Touch ID / Windows Hello passkey made elsewhere is not. The legacy signal "the last step-up here was a passkey"
   counts too.
4. The confirm screen opens on the passkey only where it is likely here; else on the next way, the passkey staying in
   "Other ways". Chosen anyway: one line "This device has none of your passkeys …" and a "Try anyway" link, no sheet.
   At the press: the server's allowCredentials are checked against the list again (a passkey removed meanwhile).
5. A sheet closed after "Try anyway": the same "none here" line, not "didn't finish".
6. Six languages.

Out: Chromium's sheet itself (we can't restyle it). Windows Hello passkeys made in another browser on the same PC
(OS-wide) are possible but rare: "Try anyway" covers them, and once used the id is listed here.

## Steps

1. This plan (first commit).
2. Server + shared schema + server unit test.
3. Web lib + components + i18n + unit tests; e2e two-step-passkey: a device-bound passkey made elsewhere opens on the
   next way and never calls the sheet; "Try anyway" works.
4. typecheck, web unit, e2e two-step-passkey, check:prepush; changes/ fragment; PR into dev.

## Decisions

none (applies docs/decisions/20261213-admin-mfa-passkey-sms.md to the device-bound case).

## Risks

- A wrong "not here" guess costs one tap ("Try anyway"); a wrong "here" guess is today's behaviour.
- Clearing site data forgets the list: the screen opens on the next way, "Try anyway" still works.
- No migration. Me grows two optional booleans.

## Tests

`bun run typecheck`, web unit (step-up-passkey, stepUp lib), server unit for the Me fields, web e2e
`two-step-passkey.spec.ts`, `bun run check:prepush`.

## Result

Done as planned. Me.session.stepUp.methods carries `passkeySynced` / `passkeyRoaming` (only when true); the web keeps
`mycel.passkeys.here.<userId>`; the confirm screen opens on the next way where no passkey can be, and "Use a passkey
anyway" is the only way to the system sheet there. Checks: typecheck, web unit (5486 pass), server passkey/step-up
unit + security (79 pass), e2e two-step-passkey (4 pass, 2 new), check:prepush. Still to see on a real Mac: the
owner's walk (PR body).
