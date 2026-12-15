# The released Mac app carries the profile Touch ID passkeys need

- Date (UTC): 2026-12-15 23:36
- Branch: `fix/mac-release-passkey-profile`
- Status: done (PR into dev)
- Where: .github/workflows (mac-app.yml, release.yml), scripts/release (mac-app.ts, provision-profile.ts), tests, docs.
  Why: the published Mac app offers no Touch ID passkey, although 0.53.0's notes say it does.
- Version impact: patch (a feature that shipped switched off in the published Mac app works as its notes say)

## Goal

An owner or admin on a Mac with Touch ID can confirm with a passkey in the Mac app they downloaded, not only in a build
signed by hand.

## What is there and what is missing

There, on `dev` since #1477: `app.configureWebAuthn` with the keychain group `YWW96288YY.com.treesoop.mycel.webauthn`;
`entitlements.mac.passkeys.plist`; `electron-builder.devid.config.ts` embeds the profile named by
`MAC_DEVID_PROVISIONING_PROFILE`; `mac-app.ts` reads the embedded profile (expiry, team, app id, keychain groups).

Missing:

1. The secret `MAC_DEVELOPER_ID_PROFILE_BASE64` is not set. The v0.53.0 Mac job ran with an empty profile and only warned.
2. Setting it would change nothing: mac-app.yml is a called workflow and sees only the secrets it declares. It does not
   declare this one, and release.yml does not pass it.
3. Nothing compares the profile's certificate with the signing one. macOS refuses to start an app that claims a
   restricted entitlement when its profile does not list the certificate that signed it.

Not needed: Associated Domains and `apple-app-site-association`. Chromium's own Touch ID authenticator makes these
passkeys, with the team's host as relying party; the app does not use Apple's AuthenticationServices.

## Scope

In: pass the secret; stop an official release whose profile is missing, expired or not for this app, team or
certificate, before the build; the certificate check on the finished app too.
Out: the app's code, the entitlements, the certificate and the other secrets, dev-build.yml, Windows Hello.

## Steps

1. mac-app.yml declares the secret (not required), release.yml passes it.
2. The profile step: in release.yml at a `v*` tag of trina-app/trina-ax, no secret is an error. Anywhere else (Run
   workflow, a fork) it stays a warning and the app is built without passkeys, as today. PR builds (desktop.yml) and
   `dist:mac` do not use this workflow.
3. `mac-app.ts --check-profile <file>`: `profileProblems` plus the certificate, against the identity in the job's
   keychain. The finished app is checked against the certificate that signed it, and an app without a profile fails
   when the build was given one.
4. docs/RELEASE-CI.md, unit tests, a changelog fragment.

## Decisions

None new. The keychain group and "never one without the other" are from
[20261213-0539-admin-mfa-passkey-sms](20261213-0539-admin-mfa-passkey-sms.md), PR 5.

## Risks

- A wrong profile would stop the app from starting for everyone who updates. Hence the checks before and after the build,
  and a launch of a build signed this way.
- When the Mac job fails, the rest of the release still goes out without a Mac app (release.yml, by design); "Re-run
  failed jobs" adds it once the secret is right.
- A new Developer ID certificate (the present one ends 2027-12-15) needs a new profile with it.
- That plan asks for a walk on a real Mac before the profile reaches a release: start, saved sign-ins, Share, an update
  from the previous release, Touch ID. Result says what was done.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, the release, workflow and passkey unit tests. On a Mac:
a signed build with the profile, its entitlements, its start from an isolated copy; the same app without the profile, to
see that macOS refuses it.

## Result

Built as planned. Checked on an Apple silicon Mac with Touch ID, 2026-12-16:

- The profile: Developer ID, team YWW96288YY, `com.treesoop.mycel`, keychain groups `YWW96288YY.*`, to 2044-12-08, made for
  the present release certificate. `--check-profile` passes it and refuses the Mac App Store one (app id, certificate).
- The published 0.53.0 has no embedded profile and no keychain group.
- A universal build signed with the Developer ID and the profile (not notarized, so nothing went to Apple): `codesign
  --strict` passes, the entitlements are those of `entitlements.mac.passkeys.plist`, `mac-app.ts` passes it up to
  Gatekeeper's "Unnotarized Developer ID", and it meets the published 0.53.0's designated requirement (what an update is
  checked against).
- It starts, and the page is told there is a platform authenticator. The same app signed without the profile and the group
  starts and is told there is none. With the group but no profile macOS kills it at start; `mac-app.ts` refuses that app.

Not done here, for a person on a Mac: making and using a passkey with a finger in a notarized build, saved sign-ins and
Share after an update from 0.53.0, and the update itself. The workflow's own run with the secret has not happened yet.
