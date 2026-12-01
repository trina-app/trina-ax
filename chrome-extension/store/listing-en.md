# Chrome Web Store listing (English)

Paste into the developer console › Store listing. Trina edition; another edition replaces the name. Written for
extension 0.10.x (use it without a team, with Claude Code, Codex or Claude). Submit together with the `chrome-v0.10.x`
release, never before its setup files exist (the command in step 2 must work).

- **Name:** Trina AX in Chrome
- **Short description (≤ 132 characters, the manifest's description):** unchanged for 0.10.0
  "Lets the Trina AX AI work in tabs of this browser when you ask it to, with the sites you are signed in to."
  It is still true and is built from `extDescription` in the code, so changing it needs a code PR. Proposed for the
  next code change (124 characters): "Lets Claude Code, Codex, Claude or your Trina AX team's AI work in this browser's tabs, with the sites you are signed in to."

- **Category:** Productivity › Workflow & Planning (Tools if that is not offered)
- **Language:** English (Korean listing: [listing-ko.md](listing-ko.md))

## Detailed description (plain text, paste as is)

Use it from Claude Code, Codex or Claude. No account needed.

Let the AI you already use work in your own Chrome: the pages you are signed in to, your tabs, your real sessions.
Ask it to open a site, read a page, fill in a form, compare prices or collect a table. Nothing is sent to Trina. If
your company uses Trina AX, you can also link a team (see "With a Trina AX team" below).

How to start with Claude Code, Codex or Claude (Mac)
1. Add the extension to Chrome and click its icon.
2. Choose "Use with Claude Code or Codex". Copy the one command it shows and paste it in Terminal once. It installs a
   small helper on your Mac (no Node, no admin password) and adds Trina AX to Claude Code, Codex and the Claude desktop
   app, whichever you have. The command looks like this:
   curl -fsSL https://trina.app/chrome/0.10.0/install.sh | sh
3. Quit your AI app and open it again, then press "Done, check" in the extension.
4. Ask your AI: "Open example.com in my Chrome and summarise it."
5. Using several Chrome profiles (work, personal)? Press "Connect all profiles". Every profile that has the extension
   is connected at once, and the profiles that do not have it yet are opened on this page, one click each.

The first time the AI wants a site, a small window asks you: Allow once, Always allow or Don't allow. Each task works in
its own window in the background, in a tab group named after the task. Your other windows and tabs are not touched.
Stop any task from the extension's icon.

With a Trina AX team
Trina AX is an AI workspace for teams. Open your team in a tab, click the extension and press Connect. Then your team
chat can work in your browser, and the side panel (click the icon or press Alt+Shift+T on a Mac, Ctrl+Shift+Y on Windows and Linux) lets you ask about the page you
are on, attach a screenshot or a file, and choose which AI answers. Site approvals and the audit log stay with your
team.

How well it works
In our 40-task test on real websites, with the same AI for every tool, it solved 30 of 40, as many as the best tool we
compared, and was the fastest when all of them succeeded (median 42.9 s against 58.7 s). Method and charts:
https://github.com/trina-app/trina-ax/tree/main/chrome-extension

Safety built in
• You decide. Chrome's "started debugging this browser" bar is shown while the AI works; closing it stops everything.
• Like Claude, the AI enters a password, code or key only when you give it one, where you asked. What you gave shows as
  [hidden key] in the answer and the logs.
• Banking, payment and crypto sites always need your explicit OK for that site. Addresses on your own computer need an
  OK per port.
• The extension never reads your cookies or site storage.
• With Claude Code, Codex or Claude, the page text and screenshots the AI asked for go only to that app on your
  computer, and from there to the AI provider you chose. They do not go to Trina.

Free to install. Claude Code, Codex and Claude need their own accounts. Setup command: Mac for now; on Windows and Linux
use it with a Trina AX team.
