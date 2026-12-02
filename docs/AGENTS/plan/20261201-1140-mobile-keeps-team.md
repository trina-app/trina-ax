# Phone app: never forget the team it has

- Date (UTC): 2026-12-01 11:40
- Branch: `fix/mobile-keeps-team`
- Status: done
- Where: `mobile/` (phone app). Why: the app sometimes opens on "Join your team" although the person is still signed
  in, and they must paste the team again (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a phone app bug fix, no protocol change; server none. It needs the next phone store build
  (`VERSION` is already 1.0.15 on dev and unreleased per the repository; 1.0.16 if 1.0.15 was uploaded meanwhile)

## Goal

The phone app shows "Join your team" only when this phone really has no team: the first install, or after the person
chose to leave. A launch that cannot read its storage for a while, a background launch, an app update, a keystore
error or a 401 never turns into "no team". When a session is really gone the app keeps the team address and opens
that team's sign-in page, so the person only signs in again.

## Root cause (read from the code)

1. `mobile/src/team.ts:11` `savedTeamUrl()` turns every SecureStore error into `null` (`catch { return null }`).
   `null` means "no team" to `App.tsx:191-207`, which sets `team = null`, and `App.tsx:254` then renders `<Setup>`
   ("Join your team"). A read that failed and an empty store look the same.
2. The team address is written with expo-secure-store's default accessibility (`team.ts:27-28`, no options), which is
   `kSecAttrAccessibleWhenUnlocked` (expo-secure-store `ios/SecureStoreModule.swift` `attributeWith`, default
   `.whenUnlocked`). While the iPhone is locked, `SecItemCopyMatching` answers `errSecInteractionNotAllowed`, the module
   throws (`searchKeyChain`, `default: throw KeyChainException`), and (1) turns it into "no team".
3. Since iPhone app 1.0.14 (commit 31305423af, `mobile/app.config.ts:101` `enableBackgroundRemoteNotifications: true`)
   iOS starts the closed app in the background for every silent sync push (`modules/push-sync`, sent whenever the person
   reads something on another device). Expo's app delegate starts React Native on every launch, background ones too, so
   `App.tsx`'s launch effect runs then, mostly while the phone is locked. The team read fails, `team` becomes `null`, and
   the suspended process keeps that state. When the person opens the app later, iOS resumes the same process and shows
   "Join your team". Nothing reads the store again on `AppState` `active`. The WebView's cookies are fine, which is why
   the person is still signed in after pasting the team again.
4. Why it looks like "after an update": an update ends the old process (which had read the team in the foreground), so
   the next start of the new build is often a background launch for a sync push while the phone is locked. Updating to
   1.0.14 is also when background launches began.

Side effects of the same false "no team" at launch (`App.tsx:192-204`):

- `labels.tidy(null, …)` (`App.tsx:204`, `src/labels.ts:86-91`): the label item is `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`,
  so it is still readable while locked, and with `origin = null` it is deleted. The notification extension then stops
  naming who and where until the phone registers again.
- `startRemovals(devices, null)` (`App.tsx:200`, `src/device.ts:78`) treats the current device as "another team's" and
  removes this phone's push device from the team. While locked the device read also fails, so it does nothing; on a
  read error of the team key alone (Android keystore) it would stop push for that team.
- `wasReinstalled` (`App.tsx:194`, `src/install.ts:30-35`): a failed keychain read with no marker creates the marker,
  so a real reinstall launched while locked skips its sign-out.

Android: background syncs are handled natively (no JS), so (3) does not happen there. But (1) still turns any
`DecryptException` from expo-secure-store (a keystore error) into "no team", and on `BadPaddingException` or a missing
keystore key expo-secure-store deletes the value itself (`SecureStoreModule.kt` `readJSONEncodedItem`). Backups are
not the cause: the expo-secure-store plugin keeps SecureStore out of Android backups, and no other plugin sets backup
rules. No storage key, store name or schema changed in any release (`git log` of `team.ts`, `address.ts`), there is no
migration that clears the team, and the app has no OTA updates (`expo-updates` is not a dependency). A 401 or an
unreachable team at launch never clears the team: only `connect` (`App.tsx:232-249`) changes it.

## Scope

In: the team read at launch, the keys read at launch, re-reading on return to the foreground, a second copy of the
team address, launch side effects only after a sure read, tests. iOS and Android.
Out: server changes; push or WebView cookie changes; a "sign out of this phone" button (none exists today).

## Steps

1. `src/team-store.ts` (pure, no native imports, slots passed in): `readTeam()` answers
   `{ kind: 'team', origin } | { kind: 'none' } | { kind: 'unreadable' }`. `none` only when every store answered "not
   found"; any thrown read is `unreadable`, never `none`. `src/team.ts` becomes a thin native wrapper.
2. Two copies of the team address (it is not a secret): the keychain/keystore item, and a small file
   `team-ax-team.json` in the app's documents (`expo-file-system`; iOS default file protection is "until first unlock", so it
   is readable while locked; Android internal storage). Written as temp file + rename, so an app killed during a write
   leaves the old or the new copy, never half of one. Read order: SecureStore, then the file. One readable copy is
   enough; when they differ, SecureStore wins and the file is rewritten. A copy found alone is written back to the
   other. Saving a new team writes both; leaving with no next team (if added later) clears both.
3. iOS keychain accessibility: every key the app reads at launch (`team-ax.origin`, `team-ax.since`,
   `team-ax.left-sessions`, self-padded, page language, devices current/pending, install id/tries, push asked) is
   written with `keychainAccessible: AFTER_FIRST_UNLOCK` (not `THIS_DEVICE_ONLY`, so an iPhone restored from a backup
   keeps the address and only signs in again). Existing items are moved over once: in a foreground launch with a sure
   read, the value is written again with the option (expo-secure-store's update sets `kSecAttrAccessible`). One helper
   `secureSlot(key)` in `src/team.ts` so no new key is written without it; a unit test fails on a bare
   `SecureStore.setItemAsync(` outside it.
4. `App.tsx` launch: `team` state gets a fourth value, `unreadable`. Then the app shows the wait spinner (not
   `<Setup>`), and reads again on `AppState` `active`, and every 2 s for up to 30 s while active; after that it shows a
   small "Your team is not open yet / Try again" screen, never the Join screen. (No separate background gate: with
   (2) and (3) a background read succeeds, and a failed one is `unreadable` and read again at `active`.)
5. Launch side effects only after a sure read: `wasReinstalled`, `startRemovals`, `labels.tidy`, `owedSignOut` and the
   notification-tap handler run once `readTeam` answered `team` or `none`, never on `unreadable`. `wasReinstalled`
   returns false without writing the marker when the keychain read threw.
6. The rule kept in code and tests: `setTeam(null)` and clearing the stored team happen only in a leave the person
   chose. A 401, a 403, "unreachable", "suspended" or a session check that says `out` keeps the team; the team page shows
   its own sign-in page (already today: `src/session-check.ts`, TeamWeb). A unit test reads `App.tsx` and fails if
   `saveTeamUrl(null)` or `setTeam(null)` is called anywhere else.
7. `changes/mobile-keeps-team.md`: "The phone app no longer asks for your team again after it was started in the
   background or updated."

## Decisions

`docs/decisions/20261201-mobile-keeps-team.md`: the phone app forgets a team only when the person leaves it; storage
read errors and server answers never mean "no team"; the team address is kept in two places and readable after the
first unlock.

## Risks

- Reinstall sign-out (`src/install.ts`) relies on the keychain outliving the app and the documents folder not. The file
  copy lives in documents, so a reinstall still finds the keychain copy and no marker: unchanged. Test it.
- `AFTER_FIRST_UNLOCK` items are readable while the phone is locked after the first unlock. They hold a team address,
  timestamps, a device id and a removal key; the session itself stays in the WebView's cookies. Acceptable; the
  notification labels already use this class.
- Android auto backup now includes `team.json` (documents are backed up, SecureStore is not). A restored phone then
  opens the team's sign-in page instead of "Join your team"; the WebView's cookies are not restored. Intended.
- No migration, no server change, no new strings beyond the Try again screen (five app languages in `src/strings.ts`).

## Tests

- `tests/unit/mobile-team-store.test.ts` (new): not found → `none`; a throw from either store → `unreadable`, never
  `none`; one copy missing → found and written back; differing copies → SecureStore wins; a half-written temp file is
  ignored.
- `tests/unit/mobile-security.test.ts` / a new launch test: no bare `SecureStore.setItemAsync` outside `secureSlot`;
  no `setTeam(null)` / `saveTeamUrl(null)` outside leave; side effects not run on `unreadable`.
- `tests/unit/mobile-*.test.ts` (existing), `cd mobile && bun run typecheck`, `bun run typecheck`, `bun run check:docs`,
  `bun run check:prepush`.
- iPhone, real device (TestFlight build): open the team, swipe to home (do not force-quit), lock, wait 1 minute, read a
  notice on the computer so a sync push arrives, unlock and open the app: the team page, not "Join your team". Also the
  same after installing an update over the old build.
- Android: a debug build where the team read throws once: the spinner, then the team; never the Join screen.

## Result

Built as planned: `mobile/src/team-store.ts` (pure: `readTeam`, `writeTeam`, `moveKeychain`), `mobile/src/secure.ts`
(`secureSlot`, `SECURE_KEYS`, `moveSecureItems`), `mobile/src/team.ts` on top of them, `App.tsx` launch with the
`unreadable` state and the Try again screen (six languages), `install.ts` says no on an unreadable keychain, tests in
`tests/unit/mobile-team-store.test.ts`. The keychain move runs at each launch before the team read until it finished;
each item is updated in place (expo-secure-store's add answers "duplicate" and updates `kSecAttrAccessible`) and read
back, so a failure keeps the old value and the move runs again. PR: see the branch.
