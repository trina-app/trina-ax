# A profile the app opened whose extension did not connect is Not connected, until it connects again

- Date: 2026-12-24
- Status: accepted
- Supersedes: in [20261207-browser-two-states](20261207-browser-two-states.md), "Connected = online, or closed while a
  desktop app of its computer that can open it is open" (now: and its last opening did not fail); in
  [20261207-browser-profile-opens-itself](20261207-browser-profile-opens-itself.md), "a profile that never connects is
  opened at most three times in ten minutes" (now: once, then Not connected until it connects)
- Branch: fix/chrome-connected-truth (the owner, 2026-12-24: "연결되었다는데? 설정에는?")
- Plan: [docs/AGENTS/plan/20261224-0210-chrome-connected-truth.md](../AGENTS/plan/20261224-0210-chrome-connected-truth.md)

- **Ask:** the AI wanted the owner's "Trina" profile; the desktop app opened its window, the extension did not connect,
  and the AI said "not connected", twice. Settings › AI browser said Connected the whole time. On the team server the
  link had last connected five days earlier; the three openings that morning all ended `timeout`, the fourth `limited`.
- **Why it disagreed:** Settings (`available`) and the AI's profile list read a guess: "a desktop app of that computer
  that can open it is open". The AI's call read what happened when it was opened. Nothing carried the result of the
  opening back into the state.
- **Rule:** one rule, `ChromeComputers.reach(user, appProfile, linkId)`, for Settings, the AI's prompt list,
  `list_browser_profiles` and whether a call opens the profile. A link whose newest `chrome.profile_open` audit row is
  `timeout` and newer than its `last_seen_at` is Not connected with reason `no_connect` (`ChromeNotConnected`). It ends
  by itself the moment the link connects (by itself a moment later, the person opening the profile, or a relink: each
  writes `last_seen_at`). Read from the audit log, so it outlives a restart and needs no migration or second record to
  clear. It reads only the link's newest `chrome.profile_open` row (one step down the index `audit_log_target_action`,
  migration 711): once `timeout` holds the profile is not opened again, so no later row hides it. Only a full wait
  (`COMPUTER_LIMITS.wakeMs`) records `timeout`; a wait its caller cut short (an MCP call with little of its time left, so
  a slow cold start is not judged on a few seconds) records `short`, which changes nothing, and the AI hears to call
  again in a moment (review of #1575).
- **What the AI does:** after the first opening that does not connect it is told the window opened and the extension did
  not connect, that opening it again does not help, and what does: `connect_browser_profile` with that profile, else the
  user clicks the extension's icon in that profile › Connect, or Open next to it in Settings › AI browser. The next call
  is refused at once with the same words, no second window. `connect_browser_profile` connects a `no_connect` profile
  again (the pair page; the server renews that same link, its sites and settings kept) instead of "already connected",
  also without a profile named.
- **What Settings shows:** Not connected, "Its window opened for the AI, but Trina AX in this browser profile did not
  connect. Connect it again: …"; in the app, its Open button pairs that profile again.
- **Diagnosis:** the server logs `chrome link refused` (reason, address, extension version) when an extension's first
  frame names no live link, the close that makes the extension forget its token.
- **Left out:** why that one profile's extension did not connect (nobody looks at the owner's Chrome); the extension is
  not changed.
- **Tests:** `tests/unit/chrome-opened-not-connected.test.ts`, `tests/unit/chrome-profile-open.test.ts`.
- **Version impact:** patch (server and web); the extension 0.20.6 only because its inputs include shared/src/api/chrome.ts (one more enum value it does not read).
