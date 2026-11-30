# Set-up guidance for Trina AX in Chrome: one optional Home row, one chat line at most every 14 days, one notice for more profiles, an admin's draft

- Date: 2026-11-30
- Status: accepted
- Supersedes: none (adds guidance to [20261128-trina-in-chrome](20261128-trina-in-chrome.md) and
  [20261128-chrome-app-led-linking](20261128-chrome-app-led-linking.md); the linking itself is unchanged)
- Branch: feat/chrome-extension-guide (the owner, 2026-11-30: "사람들한테 트리나 인 크롬을 쓰게 요청하거나, 설치 방법을
  알려주고, 이미 설치된 사람은 다른 프로필도 다 하도록 가이드를 줘야 할 듯"; plan
  [20261130-0458-chrome-extension-guide](../AGENTS/plan/20261130-0458-chrome-extension-guide.md))

- **Ask:** people do not know the AI can work in their own Chrome with their sign-ins, do not know how to set it up, and
  people who linked one profile leave the others. An admin wants to ask the team.
- **Rule, where it shows (gentle, lean):** only on a computer (never a phone, the phone app or a free-roam demo), never
  for a guest, only while the person linked no browser profile (`GET /api/chrome/links`; an older server without it:
  nothing shows). Everything closes; nothing is sent by itself.
  - Home "My setup" card: one optional row "Let Trina use your Chrome" (not counted in "n of m required"), after
    the photo row. Set up opens the three steps; done once a profile is linked. Hiding the card hides it.
  - The AI chat: one line under the newest answer, "Trina can use your own Chrome, with the sites you're signed in
    to." with Set up and ✕, when that answer used a browser (with no profile linked that is the desktop app's own
    browser, which has none of the person's sign-ins) or the question named a website (an address or a site name, not a
    file name). Only in the person's own chat of one: never shared, project, side or confidential chats. At most once in
    14 days per person; when and under which answer are kept (`prefs.chromeTip`), so it stays under that answer on
    every device until ✕, and an old chat opened again (an answer older than 10 minutes) never starts it.
  - The three steps (a sheet): 1. Add to Chrome (the Web Store page, new tab), 2. open the team's address in that
    Chrome (in the desktop app: come back to the app), 3. the icon, then Connect (in the Mac app: Connect next to the
    profile in Settings › Browser, with a button there). One line for people with several profiles. Done, ✕, Escape
    and Back close it, back where they were.
- **Rule, more profiles:** Settings › Browser's list of this computer's profiles still to connect is titled "{n} more on
  this computer" once one is linked. After the first profile linked through the desktop app, one notice, once per
  person (`prefs.chromeProfilesNudge`): "{n} more profiles on this computer can use Trina AX too" with Connect all
  (when each has the extension: the same zero-click link as Settings' Connect, one after the other) or Show (Settings ›
  Browser). The web keeps its existing line on connecting another profile.
- **Rule, the admin's ask:** Admin › Members (a computer: one quiet line under the list; a phone: the bar's ⋯) "Ask
  everyone to set up Trina AX in Chrome" opens the Everyone room with a short how-to (the store link, the team
  address, the steps, the profiles line) in its box as a draft, in the admin's language, to read, change and send
  themselves. Never over a draft already there (a notice says so). No room: a notice.
- **Why a draft in the Everyone room:** the team has no announcement system; the Everyone room is where everyone reads
  such a message, and the admin sees exactly what goes out. A new announcement feature or an automatic message was not
  wanted ("default off; nothing auto-sent").
- **Left out on purpose:** a banner or card on Home outside "My setup", a row on Admin › Home, a badge, e-mail or push,
  a line under every answer, any line in shared/project/side/confidential chats or on a phone, detecting sign-in pages
  inside the in-app browser, a team switch, reminders, any server change, endpoint or migration.
- **Tests:** `web/test/unit/chrome-guide.test.tsx`, `web/test/e2e/chrome-setup-guide.spec.ts`, rows in
  `web/test/e2e/my-setup-card.spec.ts`.
- **Version impact:** minor (new guidance on screens and two person preferences; no endpoint, no migration).
