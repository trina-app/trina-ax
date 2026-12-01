# The phone app forgets its team only when the person leaves it

- Date: 2026-12-01
- Status: accepted
- Supersedes: none
- Branch: fix/mobile-keeps-team (the owner: the app sometimes showed "Join your team" again, after an update)

- **Ask:** the phone app must never forget a team it has unless the person leaves it. When a session is gone it keeps
  the team address, so the person only signs in again.
- **Rule:** reading the saved team has three answers: a team, surely none (both copies answered empty), or
  unreadable. Unreadable is never "no team": the app shows its wait, reads again at every return to the screen and
  every 2 s on screen, then offers Try again; "Join your team" only for surely none. Nothing at launch (reinstall
  check, owed removals, label tidy) runs before a sure read. A 401, a signed-out session, an unreachable or suspended
  team keep the team; the team page shows its sign-in page.
- **Storage:** the team address is kept twice: the keychain / Keystore item (written first, wins when they differ) and
  a plain file `team-ax-team.json` in the app's documents with `{"origin": …}` only (never a token or cookie). Every
  keychain item the app writes is readable after the phone's first unlock (`AFTER_FIRST_UNLOCK`, not this-device-only,
  so a restored iPhone keeps the address); items written by earlier builds are moved once, in place, and the move is
  tried again until it finished.
- **Why:** since iPhone app 1.0.14 iOS starts the closed app in the background for silent syncs, mostly while locked;
  the keychain item was readable only while unlocked, the failed read meant "no team", and the suspended app kept the
  Join screen. Android keystore errors were read the same way.
- **Left out:** a "sign out of this phone" button; server changes.
- **Version impact:** patch; needs the next phone store build (iOS and Android).
