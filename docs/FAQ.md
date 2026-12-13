# Frequently asked questions

[한국어](FAQ.ko.md) · [简体中文](FAQ.zh.md) · [Support](../SUPPORT.md)

## Is Trina for developers?

It is a company AI workspace for teams. People use a browser; IT operates self-hosted servers. Shared files, reusable task instructions and per-person folder permissions are the difference from a separate personal chat. [Team guide](for-teams.md).

## What does it cost?

Self-hosted software is free; infrastructure, operations and AI usage are separate. Trina hosting has a Free plan: up to 3 people and 2.5 GB, in AWS Seoul. The paid plans (Starter, Team, Business: up to 5, 15 or 40 people, 80, 160 or 320 GB) run in AWS Seoul, Virginia or Singapore. AI usage is billed separately by the account you connect. On the Free plan the server sleeps when nobody uses it and opens again in about 10 seconds. After 30 days with no use the team is paused: its data is kept and it can resume. Paid plans stay on all the time. [Current prices](https://ax.trina.app/#pricing).

## Can we try it without an AI account?

Yes. [The local demo](QUICKSTART.md) starts with fictional files and AI disabled. It is not a production install or a test of model output.

## How do AI connections work?

Managed installations can use permitted Claude subscription/Anthropic API and ChatGPT/OpenAI API connections, subject to operator settings and provider terms. Eligible personal → person-assigned → group-assigned → whole-team is the selection order. Another person's private connection is not selected for you.

New Trina teams choose how to connect AI (an API key is listed first), and people can also connect their own. Subscription sharing (one Claude or ChatGPT plan answering for the whole team) is off until the owner or an admin turns it on, with a terms warning (owners are told when an admin does; in the first AI step only the owner can choose a subscription); it is an option the owner chooses. Teams that already had it keep their saved choice. Connection-level consent still applies, including to new connections when the setting was already on. This is a software capability, not permission under Anthropic's or OpenAI's plans or terms. Use only authorized accounts/plans; do not assume one personal subscription covers a company. Provider limits and charges remain separate.

Development and office local-login modes use the server OS user's CLI login; they do not use the managed selector in the same way. The one-command demo disables engines entirely. Office mode is Claude-only; choose Linux managed installation when you need its connection capabilities.

## Can administrators read everything?

Your chats with Trina are yours, with two exceptions: a chat in a team project is shared with the project's members unless you keep it to yourself, and you can share any other chat with people or groups. A room is visible to its members; admins can't open rooms they aren't in. App admins do not have a browser for everyone's private chats. Server/storage operators can read stored files and chats; hosted operators are included. Selected context goes to AI providers. Permissions do not retract earlier answers. [Security and permissions](security-and-permissions.md).

## Which files and clients work?

Text/Markdown and supported Office/PDF extraction and generation depend on installed converters. HWP/HWPX text extraction, search and original downloads are available to every team. With the optional HWP Preview plugin installed and turned on (Admin > Plugins), the AI can also make new .hwpx documents (headings as outline levels, paragraphs, bold, italic, lists, simple tables, page breaks; a team template from skills/) and fill in an existing .hwp or .hwpx (edit_hwp: placeholders, exact text, empty table cells, table rows copied from a row), changing only those parts and saving a new version or a new file in the same format. Without the plugin the AI is not offered either. Writing does not use the preview renderer, so it works while the plugin is on even where previews cannot run. It cannot make a new .hwp, and it adds no new styles, pictures or tables. Distribution-only, password-protected or signed documents, and documents with macros (scripts) or OLE objects, are not changed. Visual previews come with the same plugin (installed from the official list); its runtime is not in default release bundles. The plugin cannot be installed on Debian 12 (glibc 2.36; the pinned renderer needs 2.39), so Debian 12 has neither visual previews nor Hangul writing and filling. Original downloads and text extraction remain available. See [runtime limits](../resources/hwp/README.md). Complex layout fidelity is not guaranteed.

Desktop and phone browsers work. The Mac app (a signed DMG) and the Windows installer are on [the download page](https://ax.trina.app/download); the Mac office ZIP is a separate server bundle. The iPhone app is on the [App Store](https://apps.apple.com/app/id6829192435) and the Android app on [Google Play](https://play.google.com/store/apps/details?id=app.trina.ax); they open your team's server, so they have what that server's version has. This source supports EN/KO/ID/JA/ES/ZH (简体中文) throughout the app; check published builds’ release notes for availability.

## How do we get large media into a project?

Upload it in the web app. Open the project folder in Files, then use "Upload › Upload folder" or drop the folder on the page. Subfolders stay. Three files go up at a time, up to 20 GB per file. A large file goes on from the chunks that the server has after a dropped connection. No SSH is necessary. Open the app in a computer browser for this: phones cannot pick a folder.

Keep the page open until the row shows that the upload is done. If a file fails, the others go on, and "Try again" sends the failed ones. If the storage or the server disk has no room, the upload stops and says so. Free space, then use "Try again". A web page cannot tell a link from a file, so the picker can send the content of a linked file. Remove links first if that is a problem. Files with the same name get a new name, so a second upload of the same folder makes copies.

Connected folders and Google Drive do not fill a project folder. A connected folder is a read-only copy of a server folder at `connected/<name>`, with a limit of 100 MB per file. Google Drive gives the AI read access to a person's Drive. It does not put files in a project folder.

## Do updates and backups exist?

[Latest release](https://github.com/trina-app/trina-ax/releases/latest) is the version source of truth. The Trina update feed serves signed Linux and office updates at `https://updates.trina.app`. Review release notes and back up first. App rollback is not data rollback. [Backup/restore](BACKUP-RESTORE.md).

## Docker, offline use, and support?

A [Docker install](INSTALL-DOCKER.md) exists: `docker compose` builds the image from a signed release kit. It is newer and less tested than the Linux install, and no prebuilt image is published. The Linux installation requires systemd/cgroup v2. Self-hosting does not make cloud model inference offline. [Troubleshooting](TROUBLESHOOTING.md) · [Support and community](../SUPPORT.md).
