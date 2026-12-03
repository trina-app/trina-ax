# Windows: Explorer's Send to › Trina AX, like the Mac's share menu

- Date (UTC): 2026-12-03
- Branch: `feat/send-to-windows`
- Status: done
- Where: desktop/. Why: on a Mac, Share › Trina AX in Finder puts files into the team page's share sheet; Windows had
  no way but drag and drop or upload (parity plan [20261203-0700-windows-parity](20261203-0700-windows-parity.md), G6).
- Version impact: minor (desktop: a new way to bring files in on Windows).

## Goal

Right-click files in Explorer › Send to › Trina AX opens the same sheet the Mac's share menu opens (send to a chat,
room or folder), whether the app was running or not.

## Scope

In: the app keeps `%APPDATA%\Microsoft\Windows\SendTo\Trina AX.lnk` (target: the app, argument `--share-in`); a start
with that marker hands its files to the running app (second-instance) or takes them itself (cold start);
`ShareInbox.receiveFiles` copies regular files into the app's own folder with the Mac's checks and the phone's
limits; the uninstaller removes the shortcut (not on an update).
Out: links and text (the Mac's extension takes those too); Windows 11's top-level Share sheet (needs package identity
through a signed sparse package: the route to full parity later). On Windows 11 Send to is under "Show more options".

## Decisions

[20261203-send-to-windows](../../decisions/20261203-send-to-windows.md).

## Risks

A start with `--share-in` can be made by anything that can start programs as the person; it only offers the named
files in the person's own sheet, which they choose to send or not. A command line that also holds a `trina-ax:` link
is refused whole. Only drive and `\\server\share` paths; no device or long-path forms; no links, junctions or
shortcuts (.lnk, .url); the phone's count and size limits. No new dialog.

## Tests

`tests/unit/desktop-send-to.test.ts`, `desktop-share-in.test.ts`; desktop typecheck. Windows QA PC (Windows 11, this
branch's bundle on the official Electron 44.11.6, throwaway temp folder with its own `MYCEL_DESKTOP_USER_DATA` and a
test SendTo folder; the real SendTo folder untouched; removed after): the shortcut is written with the marker; a cold
start with a Korean-named file holds it; a second start hands b.csv over and leaves x.lnk out (the newer share
replaces the older); a start with the marker and a link changes nothing.

## Result

As planned.
