# The AI and Settings know which computer: device facts, Phase 0

- Date (UTC): 2026-12-01 10:05
- Branch: `feat/device-facts-phase0`
- Status: in progress
- Where: server (realtime, chat, chrome, integrations), shared, web, desktop. Why: the server knows people and windows
  but no devices, so the AI and Settings mix one computer's state up with another's (see docs/REPOSITORY-RULES.md)
- Version impact: minor. New facts in the AI's instructions, one additive table and column, one new line in Settings
  for people with two or more computers; nothing removed.

## Goal

The owner wrote on the Windows app in a chat started on the Mac (2026-12-01). The AI didn't know it was on Windows or
which version, drove the Mac's Chrome without saying so, read the Mac's paths as this computer's, and guessed "not
installed" for a certificate program the app's browser can never reach. A failed Aside check on Windows also turned
the Mac's "Connected" into "not installed". This is Phase 0 of the device audit (owner-approved scope): honest facts,
no cross-device features yet.

## Scope

In:
- 0a. Device facts per window: the server parses each WebSocket's User-Agent (OS, desktop/phone app version, browser).
  Newer desktop apps also send a small hello on connect (OS version, a plain name such as "MacBook Pro" or
  "Windows PC", never the hostname, and the computer's random id). Display facts only: no security decision uses them.
- 0b. One device section in every turn: the device the person writes on, their other devices online (kind, OS,
  version; not in shared chats), and a "device changed" note when the previous turn of the same person in this chat came
  from another device (turns keep a device key and label).
- 0c. Browser profiles say which computer they are on (from `app_profile`'s computer id, else the OS in `browser`). The
  AI's profile rows name it. With no profile named, `pickProfile` prefers the current computer's profile, then the
  app's own browser; another computer's profile only when the person names it (else the AI asks once). A step run on
  another computer's profile names that computer. Settings › Browser shows the computer next to the browser when the
  person's profiles are on 2+ computers.
- 0d. Local-app status per device: new table `integration_device_state` (integration × device). A check or call on one
  computer writes only its own row; the connection's own status stays "connected" while any computer is. Settings in the
  desktop app shows this computer's state, plus one line "MacBook Pro: 연결됨 · Windows PC: 설치 안 됨" only for people
  with 2+ computers. The AI hears this computer's state and the others'.
- 0e. Honest notes per app version and OS: the app's own browser never reaches programs on this computer (loopback:
  Korean certificate programs) → use Chrome/Edge on this computer; a desktop app older than 0.30.0 can't type
  passwords; older than 0.22.0 can't link Chrome from the app. Never guess "not installed".
- T0: a person with one computer sees nothing new.

Out (later phases): a devices table and "내 기기" list, device names kept across restarts, using another device on
purpose (a device parameter, remote switch, in-use bar), window↔session binding (Stage 1, another branch).

## Steps

1. `shared/src/device.ts`: UA parsing, hello cleaning, names, keys, the one sentence per device, version limits.
2. Desktop: `bridge:info` gives `device` (name from the Mac model, OS version, computer id); preload exposes it.
3. Web: the realtime client sends `dn`/`dv`/`dc` on connect; integrations take this computer's state; one line in
   the connector page/row; Settings › Browser names the computer.
4. Server: hub keeps device facts per socket; `chat/device-line.ts` builds the section; turns store their device;
   profiles carry their computer, `pickProfile` prefers this one; migration 704 (`integration_device_state`,
   `turns.device`); connection service writes per device; tools.ts tells the AI per device.
5. Docs: decision file, `docs/CONNECTIONS.md`, `changes/device-facts-phase0.md`.
6. Tests: unit (UA parse, hello, device section, device-change note, pickProfile preference, per-device writes), e2e
   Settings 1440/390 ko/en, held-out AI scenario set (20+ phrasings) on qa.trina.app after merge.

## Decisions

`docs/decisions/20261201-device-facts-phase0.md`.

## Risks

- Migration 704 (703 is the highest on dev at 601afe407b/c3ce6e1533); additive (reader 1).
- Claimed values (name, computer id) are display facts; cleaned of control/bidi characters and capped.
- Prompt size: the device section is a few lines; other devices only in the person's own chats.
- Stage 1 (window↔session binding) touches `hub.attach`; this branch adds one field there and rebases if it lands first.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the unit tests above, web e2e
for Settings at 1440/390 in ko and en.

## Result

(at the end)
