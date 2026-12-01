# Phone: 활동 (Activity) becomes a bottom tab, out of 나 (Me)

- Date (UTC): 2026-12-01 11:40
- Branch: `feat/mobile-activity-tab`
- Status: done (the owner picked A; built in this branch)
- Where: Team AX core web app (`web/src/`). Why: the phone app is the web app in a web view (mobile/README.md), so the
  phone's tabs are `web/src/lib/tabs.ts` and `web/src/components/BottomTabs.tsx`. `mobile/` needs no change.
- Version impact: minor. A visible change to the phone's main navigation; no API change, no migration.

## Goal

The owner (2026-12-01): 내 활동 sits inside Settings (나), which is inconvenient; it should be in the main navigation,
"maybe together with things like Files". 활동 is where mentions, thread replies, DMs and the app's own notices land,
the thing a person opens several times a day. Today it is two taps away behind 나, next to profile and logout.

## Chosen (the owner, 2026-12-01)

Option A, like Slack: tabs Trina · Chats · Projects · Files · Activity; the Me tab removed, Me opened from the photo
at the top right; the unread count moves to Activity; the Activity row leaves Me. (A detour through "Files inside Me"
was withdrawn the same hour.) Added after an independent review, to help people who are not developers find
settings: the photo always in the same top-right place on every tab's own top, and a one-time line at the end of
Activity: "Settings are under your photo, top right." An admin dot on the photo was asked for too; see Result.

## Today (dev at 5b529c65f1)

Phone tabs (below 768 px), `web/src/lib/tabs.ts:12` `PHONE_TABS = ['ai', 'chats', 'projects', 'files', 'me']`,
drawn by `web/src/components/BottomTabs.tsx:84-111`:

| Tab | Root (`tabs.ts:20`) | Badge (`BottomTabs.tsx`) |
| --- | --- | --- |
| 트리나 / Trina | `/` (list; ☰ drawer: search, schedules, skills, history, trash) | dot, amber when a chat waits |
| 대화 / Chats | `/rooms` | conversations with unread (`chatsMark`) |
| 프로젝트 / Projects | `/projects` | projects with unread (`useProjectsMark`) |
| 파일 / Files | `/files` (places: recent, team folders, project folders, 내 파일, trash) | none |
| 나 / Me | `/settings` | **every unread notice** (`useActivityUnread`, line 109) |

So **Files is already a tab**. 활동 is the only real destination hidden in 나.

나's list (`web/src/components/settings/SettingsDialog.tsx:278-336`, `PhoneSettingsList`):
1. Team group (`:343-361`): logo + name, 팀원 초대 (admins), 관리자 (admins, `/admin`), 다른 팀으로 전환
2. Photo row → profile (`:293-305`)
3. **활동 with its count** → `/activity` (`:307-319`), then my status and 자리 비움 (`:320`, `:366-390`)
4. Push-off line (`:323`)
5. Settings groups (`web/src/pages/settingsTabs.ts:38-54`): Account (profile, security, browser, usage, memory, export,
   allowances) · Connections (connectors, AI providers, AI apps, dev-env sites) · App (notifications, apps, about)
6. 로그아웃 (`:331-333`)

`/activity` belongs to 나: `tabs.ts:43` (`tabOf` → `'me'`), `web/src/lib/screens.ts:123-125` (parent `/settings`),
`settingsTabs.ts:104` (‹ label), `SettingsDialog.tsx:135-136` (its gear's 알림 goes back to it).

What 활동 shows (`web/src/pages/Activity.tsx:1-15`, decisions
[20261126-one-activity](../../decisions/20261126-one-activity.md), [20261127-activity-lean](../../decisions/20261127-activity-lean.md)):
one feed of every notice, newest first, grouped by day; tabs 전체 · DM · 멘션 · 스레드 with a dot on a tab with
something unread; an Unreads switch (shared with the computer); search; "Mark all as read"; a gear to Settings ›
Notifications. A row is the writer's photo, who and when, the line, and where (DM, #room › Thread); a tap opens the
place and reads it.

The computer rail is already `['ai', 'chats', 'projects', 'files', 'activity']` (`web/src/lib/rail.ts:16`), with
Settings behind the account menu. The phone is the only surface where 활동 is not a place of its own; the 11-26 decision
left it in 나 on purpose ("A sixth phone tab for 활동 ... stays in 나, two taps away"). This plan revisits that.

## References (the idea, not the wording)

- **Slack mobile**: Home · DMs · Activity · You (newer builds add Later/More). Activity is a tab with its own badge;
  You holds status, pause notifications and preferences. Files are not a tab.
- **Claude / ChatGPT mobile**: no tab bar and no activity feed (single-user). Chats, projects and the library are rows
  in a drawer; settings sit behind the account name/photo at the bottom of the drawer.
- Common rule: daily destinations are tabs; settings live behind "You" or the person's photo, not beside the places.

## Recommendation A: the phone's tabs = the computer's rail

```
Trina · Chats · Projects · Files · Activity        (5 tabs, same order as the rail)
Me = your photo, top right of each tab's own list
```

- **Added:** 활동 as the fifth tab (icon `Bell`, label `inbox.title`: Activity / 활동 / アクティビティ …), root
  `/activity`. Its badge is the one that is on 나 today (every unread notice), so each unread is still counted once.
- **Removed:** the 나 tab. Its list stays as it is, opened from a 32 px photo button (44 px hit) at the right of the top
  bar on every tab's root (Trina's empty right slot, Chats after 🔍 ⊕, Projects after its "+", Files' own bar, Activity
  after its gear). Me opens over the current tab (as Settings is a dialog over a page on the computer); ‹ closes it
  back to where you were, and no tab is lit while it is open. The photo carries no count.
- **Removed from 나's list:** the 활동 row (`SettingsDialog.tsx:307-319`). Status and 자리 비움 stay.
- **Nothing else moves:** 관리자, 팀원 초대, team switch stay in 나 (admin-only or actions, not daily places). Schedules,
  skills, history trash stay in Trina's ☰. Files stays.
- Why A: one map on both surfaces (the rail and the tabs say the same five words), nothing a person uses daily is lost,
  and settings go where Slack, Claude and ChatGPT put them. Risk: a non-developer must find settings behind a photo;
  every big phone app does this, and the photo is on every tab's root.

```
390 px, Activity tab                          390 px, Trina tab (its list)
┌─────────────────────────────────────┐       ┌─────────────────────────────────────┐
│            Activity          ⚙  (◕) │       │ ☰              Trina            (◕) │
├─────────────────────────────────────┤       ├─────────────────────────────────────┤
│ [All]  DMs  Mentions  Threads       │       │ Pinned                              │
│ ○ Unreads                   🔍  ✓✓  │       │ …                                   │
│ Today                               │       │                                     │
│ (◕) Mina · 2m                       │       │                                     │
│     @you can you check the deck…    │       │                                     │
│     #marketing › Thread             │       │                     [✦ Ask Trina]   │
├─────────────────────────────────────┤       ├─────────────────────────────────────┤
│  ✦      💬3     ▦1     📁     🔔5   │       │  ✦      💬3     ▦1     📁     🔔5   │
│ Trina  Chats Projects Files Activity│       │ Trina  Chats Projects Files Activity│
└─────────────────────────────────────┘       └─────────────────────────────────────┘
(◕) = my photo → Me (team, profile, status, settings groups, log out), opened over the tab, ‹ closes it
```

## Alternative B: keep the Me tab, Activity takes Projects' slot

```
Trina · Chats · Activity · Files · Me
Projects = a row at the top of Trina's list (as before 11-13), its count on that row
```

- Closest to Slack (Home · DMs · Activity · You) and keeps a labeled 나 tab. 나 loses only its 활동 row and its badge.
- Costs: it reverses the owner's 2026-11-13 call "Projects: a place of their own" on the phone (the rail keeps it), so
  the phone and the computer differ again; the projects' unread mark moves from a tab to a row inside Trina.

```
│  ✦      💬3     🔔5     📁      👤  │
│ Trina  Chats  Activity  Files   Me  │
```

## Badges and notification taps (both options)

- 활동 tab: `useActivityUnread()` (moved from 나, `BottomTabs.tsx:93,109`); 나 / the photo: none. 대화 and 프로젝트
  unchanged. The app icon's number (badge-v1, `web/src/lib/mobile.ts:439-455`) is unchanged.
- A tapped push (`mycel:open`, `web/src/lib/appNav.ts:53-58`): room and chat paths open in 대화 / 트리나 as today; a
  notice path `/activity/<id>` (rail.ts:38) now opens in the 활동 tab with that notice, Back goes to 활동's list, then
  per `mycel:start-tab` to Trina. `settleOpened` puts 활동's list under it (screens.ts: `/activity` becomes a root).
- Saved tab stacks (`mycel.tabStacks.v3`, `screenHistory.ts:54 knownTab`): an entry saved under `me` whose first screen
  is `/activity` takes the 활동 tab (A: every `me` entry is dropped, Me is no longer a tab).
- Android Back at 활동's root goes to the start tab, as every non-start tab does.

## Scope

In: `web/src/lib/tabs.ts` (PHONE_TABS, TAB_ROOT, tabOf, PAGE_TITLE), `web/src/components/BottomTabs.tsx`,
`web/src/lib/screens.ts` (`activity` a root), `web/src/lib/screenHistory.ts` (knownTab), `web/src/components/PhoneTopBar.tsx`
(A: the photo button; the ‹ label "Me" → "Activity" at `:51`), `SettingsDialog.tsx` (drop the 활동 row; A: Me opened
over a tab), `settingsTabs.ts:104`, `pages/Activity.tsx` (root page: no ‹; its gear's 알림 returns to it), guests
(`GuestView.tsx useGuestHidden`: 활동 stays for guests), i18n only if a new string is needed (en.ts first; A needs one:
`tabs.openMe` "Open Me" for the photo's label), docs/decisions file superseding the "sixth tab" line of
20261126-one-activity and the 나 part of "Phone tabs: 트리나 · 대화 · 파일 · 나".
Out: the computer (already has 활동 on the rail), `mobile/` native code, the Activity page's own content.

## Steps

1. Owner picks A or B.
2. Tabs + routing (tabs.ts, screens.ts, screenHistory.ts) with unit tests.
3. BottomTabs + badge move; PhoneTopBar photo (A) or Trina-list Projects row (B).
4. 나 list: drop the 활동 row; Activity page as a tab root.
5. Decision file `docs/decisions/<date>-phone-activity-tab.md`, `changes/phone-activity-tab.md`, docs screenshots.
6. Review at 390 × light/dark × ko/en/ja (five labels on a 320 px phone at large text: `line-clamp-2` already).

## Decisions

New: `docs/decisions/<date>-phone-activity-tab.md`. Supersedes the "A sixth phone tab for 활동" line of
[20261126-one-activity](../../decisions/20261126-one-activity.md) and the 나 part of DECISIONS.md "Phone tabs: 트리나 · 대화
· 파일 · 나". B also supersedes the phone part of "Projects: a place of their own".

## Risks

- Five labels at 320 px in ja/id/es ("アクティビティ", "Aktivitas", "Actividad"): two lines are allowed; check.
- A: people who look for Settings under a tab named 나; the photo must be on every tab root and in docs/help text that
  says "나 tab" (grep `tabs.me` and "나 탭" in docs and AI prompts).
- Tests that click `tab-me` (unit and e2e) move to the photo button (A) or stay (B).
- No server, migration or permission change.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, web unit `tabs`, `screens`, `screen-history`,
`bottom-tabs`, `rail`, `activity-panel-one`, `settings-dialog`; e2e phone specs that use `tab-me` / `settings-inbox`
(`phone-chats-tab.cases.ts`, `activity-tabs.spec.ts`, `activity-mark-all-read.spec.ts`) at 390 light and dark.

## Result

Built as A (decision [20261201-phone-activity-tab.md](../../decisions/20261201-phone-activity-tab.md)). Differences
from the sketch above:

- Me opens as a page pushed on the tab on show (the tab stays marked), not as a sheet with no tab marked: Back and ‹
  then work as on every other page. Opened from outside it is a stack of no tab; Android's Back there goes to 트리나.
- The photo's label reuses `tabs.me` ("Me"); no `tabs.openMe` string. One new string: `feed.meHint`.
- No admin dot: there is no cheap pending-for-admins count on the client (no join requests; problem reports go to the
  control plane; access requests are already in Activity's count; Admin's overview costs about ten requests).
- Saved stacks of the old Me tab move to Activity from the first Activity entry on (`migrateStacks`).
- Leaving a tab drops Me's pages from the top of its stack (`withoutMe`), so a tab comes back where it was before Me
  opened.
- Review follow-ups: the one-time line is marked seen only once it has scrolled into view (IntersectionObserver); the
  Me-root Back rule applies at phone width only (a tablet leaves the app as before); a moved Me stack keeps Activity
  once where it followed itself.
- Checks: typecheck, check:prepush, web unit tests and the phone e2e (chromium; WebKit for Back and the phone cases).
  Seven e2e failures that also fail on dev at 5b529c65f1 are left as they are (auth.spec ×4, account-settings recents
  ⋯, phone-admin-bar TC-377, phone-admin-system TC-269); two stale "‹ Settings" checks next to this work now expect
  "‹ Me" (QA TC-5614).
