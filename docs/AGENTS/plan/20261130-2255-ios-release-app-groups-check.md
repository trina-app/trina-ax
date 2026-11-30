# ios-release.sh: read the App Groups entitlement correctly

- Date (UTC): 2026-11-30 22:55
- Branch: `fix/ios-release-app-groups-check`
- Status: in progress
- Where: mobile/scripts/ios-release.sh. Why: the final entitlement check failed on a good build ("app groups null").
- Version impact: none, a build script only; the app is unchanged.

## Goal

`plutil -extract com.apple.security.application-groups` reads the dots as path separators, so it never finds the key
and the check printed "null" for the app and the share extension even when both were signed correctly (1.0.15).

## Scope

In: `app_groups()` converts the entitlements to JSON and reads the key by name.
Out: the other checks in the script.

## Steps

1. Replace `app_groups()` with `plutil -convert json` plus a one-line node read of the key.
2. Run it against the signed entitlements of the 1.0.15 build (app and share extension).

## Decisions

none

## Risks

Release script only. A missing key still prints `null` and the check still fails.

## Tests

Ran `app_groups` on the 1.0.15 `app-entitlements.plist` and `share-entitlements.plist`: both `["group.app.trina.ax"]`.
An empty plist gives `null`. `bash -n` passes.

## Result

Done in the PR.
