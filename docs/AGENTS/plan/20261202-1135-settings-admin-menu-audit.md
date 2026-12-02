# App menu (Settings, updates, Help), Settings names, invite while signed in, admin counts and unknown admin pages

- Date (UTC): 2026-12-02 11:35
- Branch: `fix/settings-admin-menu-audit`
- Status: done
- Where: desktop/ (menu, updater), web/ (Settings, Auth, Admin). Why: full audit 2026-12-02 items 45, 47, 48, 49, 50
- Version impact: patch — fixes and small additions to existing screens and the desktop menu; no API or data change

## Goal

People find Settings, a manual update check and a way to report a problem in the desktop app's menu; Settings has no
"앱 > 앱"; an invite link opened while signed in says at once when the link no longer works; Admin Home and Members show
the same member count; a mistyped admin address says "page not found" inside Admin.

## Scope

In:
1. Desktop menu (45): Mac app menu gets "Settings… ⌘," and "Check for updates…"; Windows/Linux get "Settings… Ctrl+,"
   under Edit; every system gets a Help menu with "Report a problem…" and "<app> help" (the website's docs), and on
   Windows/Linux also "Check for updates…" and "About <app>". "Check for updates…" checks now and says what it found in
   one line (up to date / downloading, installs on quit / ready, restart now / could not check / sign in first); the
   found update still installs quietly as before. Hidden where the updater is off (store builds, unpacked dev runs).
2. Settings names (47): the group "App" (앱) above Notifications / Apps / About becomes the product name, so Korean no
   longer reads "앱 › 앱"; "Sites for AI tasks" becomes "Internet for AI tasks" (the words its own page already uses),
   so it no longer reads like a second Browser tab. "Browser" and "Apps" keep their names: old desktop apps and texts
   point to "Settings › Apps". AI providers / Trina AX MCP untouched (settled names).
3. Invite while signed in (48): the page reads the invite first; a used, expired or unknown link shows why with
   "Go to Home" and no sign-out offer; a good link shows the sign-out choice as before.
4. Admin counts (49): Members' count and Home's member line both count active members (the seats); Home adds
   "· N disabled" when there are disabled accounts.
5. Unknown admin address (50): /admin/<unknown> shows "Page not found" inside the Admin frame with a link to Admin Home,
   instead of silently opening Admin Home.

Out: item 46 (signed-in devices list), Settings › Security (another branch changes 2FA there), the desktop link-handler
registration, P3 items 75–81 (other files or the Security page).

## Steps

1. Desktop: `DesktopUpdater.checkNow()` + strings (6 languages); menu items in buildMenu; `AppWindow.openPage(path)`.
2. Web: About opens the report sheet from `?report=1`; group and tab names in 6 languages; InviteWhileSignedIn reads the
   invite; Home/Members counts; AdminLayout not-found.
3. Tests: web unit (invite dead link, admin not found), web e2e (members count), desktop e2e (menu items, Settings opens
   /settings), unit checks.

## Decisions

none

## Risks

Six languages for every new string (desktop and web). Old team servers: the menu's Settings uses the router's open
(any server); Report a problem loads /settings/about?report=1 (an older server shows About). No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests for the touched pages, `tests/unit` i18n checks, web e2e for
admin/people, desktop e2e for the menu; ui-polish screenshots 1440/390 ko/en.

## Result

Built as planned in PR #969. Two low review points fixed (an open update notice; Settings over a team still connecting). Browser and Apps kept their names (shipped desktop apps and texts cite them).
