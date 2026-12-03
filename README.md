<div align="center">

<picture><source media="(prefers-color-scheme: dark)" srcset="editions/trina/branding/logo/mark-dark.svg"><img src="editions/trina/branding/logo/mark-light.svg" width="64" alt="Trina AX logo"></picture>

<h1>Trina AX</h1>

<b>The AI workspace your whole team shares.</b><br>
Trina AX puts your team's files, skills and tools on one server. Everyone's AI starts from them.<br>Pick up a teammate's AI session where they left off. It can open only the files the person asking can open.

</div>

**How it works.** One server runs the real Claude Code and Codex CLIs for the whole team. Their own tools are turned off (Bash, Read, Edit and the rest in Claude Code; shell and patch in Codex), so apart from web search the engine acts only through Trina's tools. The server adds who asked to every tool call, which the AI cannot change, and every file request is checked for that person. On Linux the engine runs as its own OS account inside bubblewrap, Landlock and seccomp. [How it's built](#how-its-built) · [Security and permissions](docs/security-and-permissions.md)

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v5/engine-tools-dark.png"><img src="docs/images/readme/v5/engine-tools-light.png" width="100%" alt="Mina asks. The engine, Claude Code or Codex, has its own tools (Bash, Read, Edit, shell) turned off and can only call a Trina tool such as read file. The Trina server adds who asked, as Mina, which the AI cannot change or choose. One permission check runs: the Sales folder is allowed, Finance is blocked."></picture>

<div align="center">

<a href="https://demo.trina.app"><img src="docs/images/readme/v4/try-demo-en.png" height="40" alt="Try it in 1 minute, no sign-up"></a>

</div>

**Self-host with Docker** (Linux, or a Mac with OrbStack)

```sh
git clone https://github.com/trina-app/trina-ax.git && cd trina-ax/docker
cp env.example .env && docker compose up -d --build
docker compose exec trina-ax trina-ax-setup-link   # open the link and create the owner
```

Newer and less tested than the Linux install; an Ubuntu 24.04 server needs one host setting first. [Docker guide](docs/INSTALL-DOCKER.md)

<div align="center">

Open source (AGPL-3.0) · Self-host free, no seat limit

[Website](https://ax.trina.app) · [Docs](docs/README.md) · [Pricing](https://ax.trina.app/pricing) · [Discord](https://discord.gg/zUVfSR8MVk)

English · [한국어](README.ko.md) · [日本語](README.ja.md) · [Español](README.es.md) · [简体中文](README.zh-CN.md) · [Bahasa Indonesia](README.id.md)

</div>

https://github.com/user-attachments/assets/03c2f2a7-1b6c-45b0-ad7f-4a5fcfc228ea

<p align="center"><sub>What a new hire's AI can do on day one. The 80-second story.</sub></p>

<div align="center">

<a href="https://ax.trina.app/download"><img src="docs/images/readme/v4/download-mac-en.png" height="40" alt="Download for Mac"></a>&nbsp;&nbsp;<a href="https://ax.trina.app/download"><img src="docs/images/readme/v4/download-windows-en.png" height="40" alt="Download for Windows"></a>&nbsp;&nbsp;<a href="https://apps.apple.com/app/trina-ax/id6829192435"><img src="docs/images/readme/v3/badge-app-store.svg" height="40" alt="Download on the App Store"></a>&nbsp;&nbsp;<a href="https://play.google.com/store/apps/details?id=app.trina.ax"><img src="docs/images/readme/v3/badge-google-play.png" height="40" alt="Get it on Google Play"></a><br>
<sub>Linux: .deb and AppImage (x64, arm64) on the <a href="https://ax.trina.app/download">download page</a></sub>

</div>

<p align="center"><a href="https://github.com/trina-app/trina-ax?tab=readme-ov-file"><img src="docs/images/readme/v4/star-en.png" height="44" alt="Star Trina AX on GitHub"></a><br><sub>Then press ☆ Star at the top of the page. A star helps more teams find Trina AX.</sub></p>

<br>

> [!NOTE]
> Trina AX is in heavy development: features and screens change often, and some things may break between releases.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## Set up once. Your whole team gets it.

**One AI account for the whole team.** Connect one Claude or OpenAI API key, or a plan whose terms allow it, and everyone asks with it, with token limits per person, group or team.

One person sets things up on the team server. Everyone's AI has it from their first question, in the browser or the apps. Nobody else installs Claude Code or copies skills; at most they sign in to their own accounts.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/set-up-once-en-dark.webp"><img src="docs/images/readme/v4/set-up-once-en-light.webp" width="100%" alt="One person sets up the AI account, Google, apps, the company API, Slack, skills and team files once on the Trina server, and Alex on Mac, Mina on iPhone, Sam on Windows, Leo in a browser and Jordan on Android all get them in their AI."></picture>

| | Set up once | Everyone gets |
| --- | --- | --- |
| **AI&nbsp;account** | The owner or an admin connects a Claude or OpenAI API key, or a plan whose terms allow it. | Answers for the whole team, with token limits per person, group or team. |
| **Google** | Share Drive folders, or connect one team Google account for Gmail, Calendar, Docs and Sheets. | The people you choose use them in their chats; anyone can add their own account. |
| **Apps** | Pick Higgsfield, Notion, Linear, Figma and more, or add any MCP server by its address. | The app's tools in everyone's chats, with one team sign-in or each person's own. |
| **Your company API** | Add its address, a key and a few notes. | The AI calls your own system, only under that address. |
| **Slack** | The owner or an admin adds it once. | Ask Trina in a DM or any channel it's invited to, with your own access. |
| **Skills** | Write a `SKILL.md`, or bring the skills in your `.claude` or `.codex` folder. | Everyone's AI follows the same steps. Type `/` to use one. |
| **Team&nbsp;files** | One drive with company-wide, group, project, team skill and personal folders. | Everyone's AI starts from the team's files, and opens only what that person may open. |

<table>
<tr>
<td colspan="2"><img src="docs/images/readme/v4/connected-apps.webp" alt="Admin › Connected apps, applying to everyone in the team: Google Drive, Gmail, Calendar, Docs and Sheets (one setup, then every member just signs in to Google), Slack, Notion, Linear, Atlassian, Canva, and Add one by its address"><br><sub>Admin › Connected apps: set up once for everyone in the team</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/readme/v4/team-drive-v2.webp" alt="The team drive: Company-wide, Groups, Projects, Team skills, Personal"><br><sub>One team drive</sub></td>
<td width="50%"><img src="docs/images/readme/v4/team-skills-v2.webp" alt="Team skills list with Bring my skills"><br><sub>Team skills, or bring your own</sub></td>
</tr>
</table>

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## What everyone does with it

### A new hire's AI works like the team lead's

Everyone's AI starts from the same team skills, connected apps and files. So when a new hire just asks in plain words for a proposal, a report or a checklist, their AI picks up the team's skill and template by itself and follows the same steps and format as the team lead's.

<img src="docs/images/readme/v9/same-skill.webp" width="100%" alt="On Jordan's first day, Trina's home shows “Welcome to Dawnroute, Jordan · Sam invited you”. Jordan asks Trina in plain words for a proposal for Northwind Foods; Trina picks up the team's proposal skill and template by itself, and the proposal opens. At the end, “Same team skill, same result”: Sam (team lead, 6 years at Dawnroute) and Jordan (new hire, day 1) with their proposals side by side in the same design.">

### See how teammates use AI, and pick up where they left off

Open a teammate's AI session in a team project to see exactly what they asked and how the AI did it, learn from it, and keep going from there. Each new answer runs with your own access. Share any other session with people or groups, like a file in Google Drive.

<img src="docs/images/readme/v8/shared-sessions.webp" width="100%" alt="In the Food expo project, Mina opens Sam's Expo card news session, expands Sam's steps and opens his result: four flat card news with a teal cover. She asks Trina to redo them with the team's new brand photos and Card news skill; Trina's answer, run with her access, rebuilds the four cards in the same file with photos, a big B14 cover, the box sizes, a 10% expo offer and the 2 PM live demo.">

### Works on your own computer, with the whole team's brain

Your team's AI runs on the team server and decides each step there; the actual work runs on your own computer, in your own Chrome, signed in to your own sites. Your computer only does what the server asks: open sites you allowed, use apps you connected, and run commands you approve with Run. On websites the AI checks with you before it buys, pays, deletes for good or posts as you.

<img src="docs/images/readme/v9/your-chrome.webp" width="100%" alt="Mina attaches Expo booth staff.xlsx from her computer and asks Trina to register these people on the office event desk in her Chrome. Trina reads the sheet, finds the desk's address in the team's Expo brief, and fills the two steps on the Dawnroute event desk in her own Chrome: four people, then their Thursday and Friday shifts. The page confirms “4 people and 8 shifts saved for booth B14”. Then, in the desktop app, she asks Trina to save the booth shift plan as a CSV in her Downloads: Trina shows the exact command, she clicks Run, and the file is printed in her own terminal.">

### Share folders like Google Drive. Each person's AI gets the same access

Share folders with people and groups as you would in Google Drive: viewer or editor, or limit a folder to a few people. Each person's AI can open exactly what that person can, because every file request, from a person or their AI, goes through one permission check on the server. Mina can't open Finance, so neither can her AI. [How permissions work](docs/PERMISSIONS.md)

<img src="docs/images/readme/v8/folder-access.webp" width="100%" alt="In Admin › Folder permissions, an admin opens the Sales folder's Share dialog, adds the Marketing group, turns on Limit access and makes Marketing a Viewer, then saves. Under What a person can open, Mina's list shows Finance under Can't open: her AI opens the same folders she can.">

**Files found by what they are.** Every night the team's AI reads new and changed files in shared, group and project folders and keeps one line per file saying what it is, so a scan named `temp.pdf` or a photo named `IMG_2031.jpg` is found by its content. It uses the team's AI account and never reads personal folders. In a test with 2,238 made-up files, Claude Code found the right file for 181 of 184 questions with these lines, and for 172 without them.

<table>
<tr>
<td width="50%"><h4>Scheduled tasks</h4>Ask once; Trina repeats it on your schedule, in your team's time zone.<br><br><img src="docs/images/readme/v4/scheduled-list.webp" alt="The Scheduled tasks page: six tasks, each with what it does, when it repeats and its last run"></td>
<td width="50%"><h4>Guests</h4>Invite people outside the company into a group chat or project, and choose whether they can use the AI.<br><br><img src="docs/images/readme/v4/guest-room.webp" alt="The Launch email group chat with Morgan Reyes, a guest from an agency: subject line options, a mention and Trina's answer"></td>
</tr>
<tr>
<td width="50%"><h4>Usage and limits</h4>Answers, tokens and estimated cost per person; token limits per person, group or team.<br><br><img src="docs/images/readme/v4/usage-v2.webp" alt="The admin usage page: tokens, answers and estimated cost per person"></td>
<td width="50%"><h4>Search everything</h4>⌘K across chats, history, projects, files, skills and scheduled tasks.<br><br><img src="docs/site/images/search/palette.webp" alt="The ⌘K search over chats, history, projects, files, skills and scheduled tasks"></td>
</tr>
<tr>
<td colspan="2"><h4>Team chat like Slack, with Trina beside every room</h4>Channels for everyone and each group, private channels, direct messages, group chats, threads and @mentions, on the web, desktop and phone. Ask Trina in a side chat only you see, and send the answer to the room in one click.<br><br><img src="docs/images/readme/v4/team-chat.webp" alt="The Marketing channel in the team chat: channels and direct messages on the left, reactions and @mentions, an answer sent to the channel, and a thread open on the right"></td>
</tr>
</table>

- **Every change is kept.** By a person or their AI; bring back any version.
- **In-app browser.** In the desktop app, Trina opens websites in a pane beside your chat, reads them, clicks and fills in forms while you watch; Stop ends it. It asks before a new site unless you allow all websites.
- **Your AI apps, in your own browser.** Link your Chrome, Edge or Brave profiles once, and Trina's AI, Claude Code, Codex and Claude can work in them, signed in as you. [Trina AX in Chrome](chrome-extension/README.md)
- **Apps post into rooms.** Sentry, GitHub, Stripe, Jira and HubSpot updates arrive as cards.
- **Find work files.** The desktop app finds recent work files on your computer and adds the ones you pick.
- **Documents.** Reads Hangul (HWP/HWPX) text; previews PDF and PowerPoint.
- **Every device.** Mac, Windows, Linux, iPhone, Android and any browser, in six languages.

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## How it's built

One server runs Claude Code and Codex as the engine for the whole team. Everyone's devices talk to that server, and the server talks to the AI account your team connects.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v5/architecture-dark.png"><img src="docs/images/readme/v5/architecture-light.png" width="100%" alt="Everyone's devices (Mac, Windows, iPhone, Android, browser) connect to the team's Trina server. Inside it, one permission check sits in front of the engine (Claude Code or Codex; its own OS account and sandbox on Linux), the team drive and connected apps. The server sends requests to the AI account the team connects."></picture>

How one server keeps everyone's AI apart: [the technical details](docs/how-permissions-work.md).

### The AI has no access of its own

Every file request, from a person or their AI, goes through one permission check on the server. The same question, "Summarize our onboarding policy," can use an HR file only for a person permitted to read it. A skill tells the AI how to do a task; it never gives extra access. When the AI hands part of a big request to helper AIs, each helper works as the same person, with the same access check on every file request.

### Claude Code and Codex work only through Trina's tools

On every install, Trina turns off the engines' own shell and file tools (Bash, Read, Edit and the rest in Claude Code; the shell and patch tools in Codex). The AI can act only through Trina's tools, and every file it opens through them is checked against the access of the person who asked.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v5/engine-tools-dark.png"><img src="docs/images/readme/v5/engine-tools-light.png" width="100%" alt="Mina asks. The engine, Claude Code or Codex, has its own tools (Bash, Read, Edit, shell) turned off and can only call a Trina tool such as read file. The Trina server adds who asked, as Mina, which the AI cannot change or choose. One permission check runs: the Sales folder is allowed, Finance is blocked."></picture>

### The engine runs in a sandbox (Linux servers)

On a Linux server the engine runs as its own account inside a bubblewrap, Landlock and seccomp sandbox. This sandbox is Linux-only: an office Mac runs the engine as the logged-in user, and development mode is not production account isolation.

### Secrets stay out of answers

When the AI signs in to a site for you, it never repeats a secret you gave: the answer, the steps, the records and the logs show `[hidden key]`, and a typed password shows only as its length. The team server also hides anything that looks like a key, token or password in what the browser reads before it reaches the AI, the chat's records or the logs.

### Wider sharing asks first, and access is logged

The server asks for confirmation when restricted content is about to be written where more people can see it. The owner and admins open a team project only after adding themselves, which its members see and the activity log records. The AI never opens office-network, local or cloud metadata addresses, and a web address it wrote itself asks you the first time for each site.

### Your AI account, your bill

Trina provides the workspace, not the AI: connect Claude or OpenAI accounts and plans authorized for your use. AI usage is billed by the account you connect, with token limits per person, group or team. Prompts, relevant conversation history and the file and tool content a request needs go to that provider.

### Open source, self-hostable

Trina AX is open source under AGPL-3.0, and self-hosting is free with no seat limit. Run it on your own Linux server, a Windows PC, Docker or an office Mac, or let Trina host it. Self-hosting is not offline: the AI provider you connect still receives what each request needs. [Security and permissions](docs/security-and-permissions.md)

<details>
<summary><b>Data, limits and what we don't promise</b></summary>

### What we don't promise

- Self-hosting is not offline: the context a request needs goes to the AI provider you connect, and configured integrations receive their requests. Each Codex web search sends the conversation so far to OpenAI's search service. With OpenRouter for speech, allowed by an admin, the sound of video and audio files goes to OpenRouter. The server asks `updates.trina.app` for its own public address every 30 minutes (`MYCEL_EXIT_ADDRESS_CHECK=off` turns that off). [Details](docs/security-and-permissions.md)
- Server operators can read stored files and chats, including Trina operators for hosting. App admins don't get a browser for everyone's private conversations.
- Removing folder access does not erase earlier answers. The wider-sharing check is not universal data-loss prevention.
- No security certification, perfect answers, guaranteed savings or automatic legal, financial or HR decisions. Review outputs and deployment boundaries.
- Linux servers run no OCR: the AI sees photos and scanned pages as images, but they are not text-searchable. Office Macs cannot read video yet.
- HWP/HWPX text works for every team; [previews and making Hangul documents](resources/hwp/README.md) need the optional HWP Preview plugin (macOS, or Linux with glibc 2.39+; not Debian 12).
- Connections: a person's own eligible connection comes first, then one assigned to the person, a group, then the whole team. On fresh Trina teams, one company connection can serve the whole team by default; existing saved choices persist. **This software setting does not grant permission under Anthropic's or OpenAI's terms.** [Connection details](docs/FAQ.md)
- Linux self-hosting needs Debian 12/13 or Ubuntu 24.04, systemd with cgroup v2, amd64 or arm64, 4 GB RAM and 20 GB disk. Your IT team installs, updates and restores backups.

</details>

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## Get started

- **Try it in your browser:** nothing to install; a fictional team with the AI off. [Open the demo](https://ax.trina.app/demo/)
- **Trina hosting:** no server to run. Start on the Free plan (up to 3 people), and move to a monthly plan when the team grows. [Pricing](https://ax.trina.app/pricing)
- **Apps:** [Mac, Windows, Linux, iPhone, Android](https://ax.trina.app/download), or any browser.
- **Self-host:** your own Linux server, a Windows PC, Docker or an office Mac. Free. [Linux](docs/INSTALL-LINUX.en.md) · [Windows PC](docs/INSTALL-WINDOWS.md) · [Docker](docs/INSTALL-DOCKER.md) · [Office Mac](docs/OFFICE.en.md) · [Install with your AI agent](docs/INSTALL-LINUX.en.md#install-with-your-ai-agent)

<b>Self-host with Docker</b> (Linux, or a Mac with OrbStack)

```sh
git clone https://github.com/trina-app/trina-ax.git && cd trina-ax/docker
cp env.example .env && docker compose up -d --build
docker compose exec trina-ax trina-ax-setup-link   # open the link and create the owner
```

Newer and less tested than the Linux install; an Ubuntu 24.04 server needs one host setting first. [Docker guide](docs/INSTALL-DOCKER.md)

<b>Try it on your computer in 10 minutes</b> (fictional team, AI off)

```sh
git clone https://github.com/trina-app/trina-ax.git && cd trina-ax
bun install --frozen-lockfile && bun run demo   # → http://127.0.0.1:19760 · alice / teamax-demo-1
```

Needs Bun 1.3.12 and Go 1.27+. Not a production install. [Walkthrough](docs/QUICKSTART.md)

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## Community

If Trina AX helps your team, a ⭐ on GitHub helps other teams find it.

[Discord](https://discord.gg/zUVfSR8MVk) · [X](https://x.com/trina_ax) · [Releases](https://github.com/trina-app/trina-ax/releases/latest) · [Changes](CHANGELOG.md) · [Support](SUPPORT.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Development](docs/DEVELOPMENT.md) · [Configuration](docs/CONFIGURATION.md) · [llms.txt](llms.txt)

The app speaks English, Korean, Indonesian, Japanese, Spanish and Simplified Chinese. Fictional company and people in every picture.

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## License

Free to use, including commercially, under [AGPL-3.0-only](LICENSE). If you offer a modified version over a network, offer its source to those users. The cloud protocol is MIT ([license](shared/src/cloud-protocol/LICENSE)). [Notices](NOTICE) · [Third-party notices](docs/THIRD-PARTY-NOTICES.md)

Claude Code and Codex have their own terms; this project is not endorsed by Anthropic or OpenAI. Claude is a trademark of Anthropic.
