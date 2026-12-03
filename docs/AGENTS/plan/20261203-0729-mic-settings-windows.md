# A blocked microphone in the Windows app: the right words and Open Settings

- Date (UTC): 2026-12-03
- Branch: `feat/mic-settings-windows`
- Status: done
- Where: desktop/, web/. Why: in the Mac app a blocked microphone says where macOS keeps the switch and has Open
  Settings; in the Windows app it said "allow it in your browser settings" (there is no browser) and had no button
  (parity plan [20261203-0700-windows-parity](20261203-0700-windows-parity.md), G4).
- Version impact: minor (desktop + web: a button and words on Windows).

## Goal

The Windows app names Windows Settings › Privacy & security › Microphone and both switches desktop apps need
("Microphone access" and "Let desktop apps access your microphone"), with Open Settings next to it, as on a Mac.

## Scope

In: `openMicSettings` in the bridge on win32; main opens only the fixed `ms-settings:privacy-microphone` (nothing from
the page); `micErrorKey` / `micDeniedKey` take the desktop's OS (`voice.deniedWindows`, six languages); the desktop
e2e expects the bridge call on Windows.
Out: Linux (no one settings page; the plain words stay).

## Decisions

none.

## Risks

Low: a fixed address, the same IPC as the Mac.

## Tests

`web/test/unit/macDictation.test.ts` (Windows and Linux cases), web and desktop typecheck, check:i18n, desktop e2e
`dictation.spec.ts` on the Windows runner. Windows QA PC (Windows 11, official Electron 44.11.6 in a throwaway temp
folder, removed after): `shell.openExternal('ms-settings:privacy-microphone')` resolves (Windows takes the address;
Settings was already running there, so no new window could be counted).

## Result

As planned.
