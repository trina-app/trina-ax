# Unread count on the Windows taskbar button (and the Linux launcher)

- Date (UTC): 2026-12-03 07:45
- Branch: `feat/win-taskbar-badge`
- Status: done
- Where: desktop/. Why: a Mac shows how many chats and rooms want the person on the Dock icon; Windows showed nothing
  (parity plan [20261203-0700-windows-parity](20261203-0700-windows-parity.md), G1).
- Version impact: minor (desktop: a new visible thing on Windows and Linux).

## Goal

The same count (1-9, then 9+) or dot the Dock shows appears over the Trina AX button on the Windows taskbar, and as the
launcher count on Linux desktops that read it (.deb install). It clears when the team page goes away, as on a Mac.

## Scope

In: `bridge:badge` on win32 (`BrowserWindow.setOverlayIcon` with a drawn PNG and words for screen readers in the six
app languages) and linux (`app.setBadgeCount`, no dot); the team switch clears it; a new window gets it back.
Out: the AppImage (no .desktop entry, so no launcher count); Windows' own taskbar badge API for packaged (MSIX) apps.

## Steps

1. `desktop/src/common/taskbar-badge.ts`: label, pixels (red circle, 3x5 digits scaled), PNG with node:zlib.
2. main.ts `bridge:badge` per platform; `showTaskbarBadge()` on a new window; AppWindow `badgeCleared` from disposeTeam.
3. i18n `badge.count` / `badge.dot` in six languages.

## Decisions

none (follows docs/DECISIONS.md "The Dock's dot for unread rooms").

## Risks

Low. The page still sends only a number and a flag; nothing else reaches the taskbar.

## Tests

`tests/unit/e-taskbar-badge.test.ts` (labels, pixels, PNG round trip, wiring), `e-notify.test.ts`; desktop typecheck.
Windows QA PC (Windows 11, Electron 44.11.6 from the official zip in a throwaway temp folder, removed after): the PNGs
load as 16x16 images, `setOverlayIcon` takes 3, 9+, the dot and null without an error, and a capture of the window
shows the three overlays drawn right. The taskbar itself could not be photographed (the PC's session has no display
attached over SSH): one look by a person on a Windows PC is still wanted.

## Result

As planned.
