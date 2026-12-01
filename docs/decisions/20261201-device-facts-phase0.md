# The AI and Settings know which device: device facts, Phase 0

- Date: 2026-12-01
- Status: accepted
- Supersedes: none
- Branch: feat/device-facts-phase0 (the owner, 2026-12-01: a Mac chat continued on the Windows app 0.20.1)

- **Ask:** the owner wrote on the Windows app in a chat started on the Mac. The AI didn't know it was on Windows or on
  which version, drove the Mac's Chrome without saying so, took the Mac's `/Users/…` paths for this computer's, and told
  them to install a certificate program the app's own browser can never reach. A failed Aside check on Windows also
  turned the Mac's "Connected" into "not installed". The device audit's Phase 0 (owner-approved scope): honest facts, no
  cross-device features.
- **Rule: device facts per window.** The server reads each WebSocket's User-Agent (`shared/src/device.ts`
  `deviceOfUserAgent`): kind (desktop app, phone app, web, side panel), system, the app's version, the web browser. A
  desktop app from this version on also says on connect (`WsConnectQuery` `dn`/`dv`/`dc`, from `DesktopBridge.device`):
  a plain name (a Mac's model family, "Windows PC", "Linux PC"; never the hostname, which often carries the person's
  name), the system's version ("macOS 15.1", "Windows 11") and the computer's random id (the one its browser profile
  links already carry in `app_profile`). These are **display facts**: a window can claim anything, so no access or
  routing decision uses them. Claimed text is cleaned of control, format and bidi characters and capped at 40.
- **Rule: a Device section in every turn** (`server/src/chat/device-line.ts`, in the first instructions and in each
  `<turn_context>`): the device the message came from, the person's other devices online (not in a shared chat), and,
  when the person's previous message in this chat came from another device (`turns.device`, migration 475; the web
  page and the desktop app on one computer count as one), a note that earlier files, paths, programs and browsers are
  that device's. Never for a scheduled run or Slack (nobody is at a device). Claude Code's floor: it states the
  platform and OS in every session.
- **Rule: abilities by app version and system, said before anyone asks.** The app's own browser never reaches
  programs on its computer (loopback is blocked by design, `desktop/src/main/pane/net-guard.ts`), so Korean
  certificate and e-signature programs never work there: the AI says so and does that step in Chrome or Edge with the
  extension on this computer, never "not installed". A desktop app older than 0.30.0 can't type passwords in its
  browser; older than 0.22.0 can't link Chrome from the app (`DESKTOP_ABILITIES`, keyed on the version the window says,
  so a forgotten bridge bump still tells the truth).
- **Rule: browser profiles stay on this computer.** Each profile is on a computer: its app key's computer id, else
  the system in its browser name ("Chrome on Mac"); unknown counts as here (the behaviour before). Without a `profile`,
  `pickProfile` takes this computer's profile, then the app's own browser; a profile known to be on another computer
  is used only when the person names it (else the call is refused and the AI asks once, naming that computer). A step
  there reads "Work · MacBook Pro"; on this computer just "Work" (the device you type on is never named). Settings ›
  Browser shows each profile's computer only when the profiles are on two or more systems (two Macs are not told apart
  there in Phase 0: an id made again after a reinstall would look like a second Mac). An id that differs from this
  computer's on the same system counts as elsewhere only while that other computer is online. Shared chats and
  schedules keep what they do today (the reviews' cases 8 and 20).
- **Rule: an app on the computer, per computer.** `integration_device_state` (integration × device key: the computer
  id, else "os:<system>") keeps each computer's last check or call. A computer writes only its own row; a failure there
  leaves the connection's own status alone while another computer found it working; a computer that starts to say its
  id replaces the row its system wrote before, and a row of the same system and name under another id that is not online
  (a reinstall made a new id) goes. Trade-off: two older apps of one person on one system share one "os:" row. The desktop app shows its own computer's state (`forThisComputer`) and,
  only for two or more computers, one line "MacBook Pro: 연결됨 · Windows PC (이 컴퓨터): 설치 안 됨". The AI hears this
  computer's last check and the other computers'.
- **Lean (T0):** a person with one computer sees nothing new: no device names in labels, no per-device line, no new row;
  the AI's section is one line about their device.
- **Left out (later phases):** a devices table and "내 기기" list, names kept across restarts, using another device on
  purpose (a device parameter, the switch on the device, the in-use bar), MCP tools naming devices. Window ↔ session
  binding is Stage 1, another branch. The computer id is sent to each team server the app opens, as `app_profile`
  already was; a per-team id (the security review's R1) comes with the devices table, where identity starts to matter.
- **Tests:** `tests/unit/device-facts.test.ts` (User-Agent and hello, the section and the change note, pickProfile's
  preference, per-computer writes through the server). Version impact: minor (new facts for the AI, one additive table
  and column, one Settings line for people with 2+ computers).
