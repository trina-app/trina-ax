# Settings › AI browser: a closed browser profile says "Closed", not "Not reachable"

- Date (UTC): 2026-12-07 09:18
- Branch: `fix/chrome-closed-profile-wording`
- Status: done
- Where: web (Settings › AI browser), shared (desktop ability version). Why: wording of one row state (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch. Wording of an existing state; no new feature, API or setting.

## Goal

The owner (2026-12-07): every linked profile whose Chrome window is simply closed reads "Not reachable · last used 6
days ago", which looks broken. Chrome runs an extension only while its profile has a window, so closing Chrome turns
every row into "cannot connect". Since #1196 (desktop app 0.43.0+) the desktop app opens a closed profile by itself when
the AI needs it (docs/decisions/20261207-browser-profile-opens-itself.md). The row should say so calmly.

## Scope

In:
- Inside the desktop app, a linked profile of this computer with the extension installed (the existing
  `profile.installed` branch of LinkRow) that is offline: state "Closed · last used {when}" (or "Closed").
- Its hint: when this app opens it by itself (app version 0.43.0 or later, the same version the server checks), "It
  opens by itself when the AI needs it, while this app is open"; an older app: "Open it so the AI can use it" (no
  promise).
- "Not reachable" stays for the rest: extension gone, a profile not known on this computer, outside the app.
- The 0.43.0 number moves to `DESKTOP_ABILITIES.openProfile` (shared/src/device.ts); the server's DESKTOP_OPEN_VERSION
  reads it, so the UI and the server cannot drift.
- en, ko, ja, zh, es, id. No new button; Open / Add again stay as they are.

Out: anything the server does when the AI needs the profile; the web page outside the app (it cannot know the
computer).

## Steps

1. `DESKTOP_ABILITIES.openProfile = '0.43.0'`; the server constant points to it.
2. ChromeLinkView prop `opensItself` (set by ChromeLinkSettings from the bridge's appVersion); LinkRow state + hint.
3. i18n keys `settings.chrome.closed`, `settings.chrome.closedSince`, `settings.chrome.opensItselfHint`; reword
   `settings.chrome.closedHint` (it said "not answering").
4. web/test/unit/chrome-link.test.tsx: closed + opens itself, closed + older app, extension gone still "Not reachable".
5. changes/chrome-closed-profile-wording.md.

## Decisions

none (applies docs/decisions/20261207-browser-profile-opens-itself.md to the Settings row).

## Risks

Wording only; six languages; desktop app only (profiles are known only there).

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test web/test/unit/chrome-link.test.tsx`, the i18n check, the
server chrome computer tests.

## Result

Built as planned: "Closed · last used {when}" for an offline linked profile of this computer with the extension in it; the hint promises it opens by itself only in a desktop app 0.43.0 or later (`DESKTOP_ABILITIES.openProfile`, which the server constant now reads). Tests: chrome-link.test.tsx (38 pass), chrome-computer + device-facts, typecheck, check:prepush.
