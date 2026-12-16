# A test copy of the desktop app leaves the person's real settings alone

- Date (UTC): 2026-12-16 00:48
- Branch: `fix/test-copy-home-isolation`
- Status: done (PR into dev)
- Where: desktop/src/main (main.ts, chrome-local.ts), tests. Why: `MYCEL_DESKTOP_USER_DATA` moves only the app's own data
  folder, so a test copy changed the tester's real AI app settings.
- Version impact: none (the installed app does not change; only test copies and development runs)

## Goal

Starting a copy of the app with its own data folder, or a development run, changes nothing the installed app or the
person's other apps use. Found 2026-12-16: a signed scratch copy started with `MYCEL_DESKTOP_USER_DATA` ran the Chrome
helper's `install` on the real home folder (Claude Code, Codex and the Claude app settings, the browsers' host files).

Cause: `ChromeLocalSetup` works on `os.homedir()` and hands on variables such as `CODEX_HOME`. A new data folder has no
record of an earlier setup, so the setup is always due, 5 seconds after the window opens.

## Scope

What runs at start and reaches outside the data folder:

| What | Test copy today | Here |
|---|---|---|
| Chrome helper setup (`ChromeLocalSetup`) | runs on the real home | never |
| Share inbox (`ShareInbox`) | removes shares older than 30 minutes from the real App Group folder | never opens it |
| LaunchServices (`lsregister -f`), browser host files, Send to shortcut, Windows app identity | already kept apart | no change |
| `setAsDefaultProtocolClient` | a packaged copy takes the links (on Windows the registry then names its .exe) | left: scripts/ci/linux-install-check.sh starts the installed app with its own data folder and needs it |
| macOS adding the copy's Share extension to the Share menu | the system does it by itself when the copy starts | left: not our code |

## Steps

1. `setsUpChromeLocal` in chrome-local.ts: an installed (packaged) app without its own data folder and not a store build,
   as today. A development run only when it names the helper (`MYCEL_CHROME_LOCAL_HELPER`, as documented) and has no data
   folder of its own. main.ts makes the setup only then; the timer, Settings and the bridge already take null.
2. The Share inbox: only the installed app looks at the App Group (a development run keeps its test folder).
3. Unit tests.

## Decisions

None. The rule is the one of common/link-handler.ts (audit 2026-12-02): a copy with its own data folder is not the
installed app.

## Risks

- The installed app must keep both: tests for macOS, Windows and Linux (.deb and AppImage).
- Trying the setup for real needs an installed app with a made-up HOME, or a development run that names the helper.

## Tests

Unit: e-desktop-chrome-local, e-desktop-link-handler, desktop-share-in, e-desktop-common; `bun run typecheck`,
`bun run check:prepush`.

## Result

Built as planned. Unit tests cover the rule for macOS, Windows and Linux, packaged and development, with and without an
own data folder; nothing was started on a real home folder. In a test copy the Settings row for the setup is not shown
(the bridge says there is none). Left for later, as in the table: the link claim and the Share menu entry.
