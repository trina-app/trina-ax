# Phone tabs: 트리나 · 대화 · 프로젝트 · 파일 · 활동; 나 opens from the photo

- Date: 2026-12-01
- Status: accepted (the 활동 tab's name and count: superseded by [20261209-simple-member-ui-2.md](20261209-simple-member-ui-2.md), 알림 in the same place, a number only for what calls me; the tabs and the photo stay)
- Supersedes: the "A sixth phone tab for 활동 … stays in 나" line and the 나 tab's count in
  [Every notice is in one 활동](20261126-one-activity.md), and the 나 tab of
  [Phone tabs: 트리나 · 대화 · 파일 · 나](../DECISIONS.md#phone-tabs-트리나--대화--파일--나-featnav-rail-p5-2026-11-13-navigation-redesign-p5)
- Branch: feat/mobile-activity-tab (the owner, 2026-12-01; plan
  [20261201-1140-mobile-activity-tab.md](../AGENTS/plan/20261201-1140-mobile-activity-tab.md), option A)

- **Ask:** the owner found 내 활동 inside Settings (나) inconvenient and wanted it in the main navigation, like Slack's
  Activity tab. After one round of options the owner chose A: Activity as a tab, the 나 tab removed, 나 opened from the
  person's photo at the top right, as Slack opens You from the avatar.
- **Rule:**
  - **Five tabs:** 트리나 · 대화 · 프로젝트 · 파일 · 활동, the computer rail's five places in the same order
    (`web/src/lib/tabs.ts` PHONE_TABS, `lib/rail.ts`). The computer is unchanged.
  - **활동 is a tab.** Its root is `/activity` (one screen whatever `?tab=` or `?n=`); one notice by its id
    (`/activity/<id>`, a notification's tap) is under it. The count of every unread notice (`useActivityUnread`) moves
    from 나 to 활동, so each unread thing is still counted once. 나's list has no 활동 row.
  - **나 is no tab.** The person's photo (28 px in a 44 px button, `components/MeButton.tsx`) is the last thing at the
    right of every tab's own top bar (트리나, 대화, 프로젝트, 파일, 활동), always in that place, never on a page under a
    tab. A tap pushes `/settings` on the stack of the tab on show: that tab stays marked, and ‹ on 나's list (named
    after where it goes) and the phone's own Back return there. Leaving that tab drops 나's pages from the top of its
    stack (`withoutMe`), so the tab comes back where it was before 나 opened, as Slack's You closes. 나 opened from outside (a link, a notification) is a
    stack of no tab: no tab is marked, ‹ falls back to 트리나, and Android's Back at its list goes to the start tab,
    never out of the app (`lib/appNav.ts`, `isMePath`; phone width only, a tablet leaves as before). Settings sections and Admin keep their parents
    (`lib/screens.ts`, tab `null`).
  - **A one-time line** at the end of 활동 on a phone: "Settings are under your photo, top right." (`feed.meHint`). It
    shows until it has scrolled into view once (IntersectionObserver; localStorage `mycel.meHint.seen`), then never again on
    that browser. Storage blocked: never shown.
  - **Kept history after the update:** an entry of the old 나 tab takes its first screen's tab (`knownTab`): 활동 when
    it started there, else none. A saved 나 stack (sessionStorage) gives what it had from 활동 on to 활동, unless 활동
    has its own, with 활동 kept once where it followed itself (`/activity`, then `/activity?tab=mentions`), and drops the
    Settings pages before it (`migrateStacks`).
- **Why:** 활동 is visited several times a day; Settings rarely. Slack, Claude and ChatGPT put settings behind the
  person's photo or name. The phone and the computer now show the same five places.
- **Left out:**
  - **An admin dot on the photo.** Asked for "when an admin has something pending (join requests, problem reports),
    reusing existing counts". There is no such count on the client: join requests do not exist in the web app,
    problem reports go to the control plane's bot room, and access requests that wait on an admin are notices, already
    in 활동's count. The only "needs attention" source, Admin's overview (`pages/admin/overview.tsx`), sends about ten
    requests (the owner's server checks among them), too heavy for every tab's top bar. It comes back with a cheap
    server count if asked.
  - A count on the photo. 나 has nothing to count; 활동's tab has the notices.
- **Tests:** web unit `phone-nav.test.tsx` (the bar, the counts, the photo on every tab's top and nowhere else, 나's
  list with ‹ and no 활동 row), `phone-tabs-v2.test.ts`, `screens.test.ts` (활동 a root, a notice under it, 나 no tab's,
  `knownTab` and `migrateStacks`), `app-nav.test.ts` (Back from 나), `phone-me-files.test.tsx` (the photo pushes
  /settings); e2e phone specs through `test/e2e/nav.ts` (`openTab(page, 'me')` taps the photo).
- **Version impact:** minor. A visible change to the phone's main navigation; no API change, no migration.
