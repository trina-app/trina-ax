<div align="center">

<picture><source media="(prefers-color-scheme: dark)" srcset="../editions/trina/branding/logo/mark-dark.svg"><img src="../editions/trina/branding/logo/mark-light.svg" width="56" alt="Trina AX logo"></picture>

<h1>Trina AX in Chrome</h1>

<b>Your AI works in your real Chrome. Every profile, every account.</b><br>
Ask from Trina, Claude Code, Codex or Chrome's side panel. It works in its own background windows,<br>
so your mouse, your keyboard and the tab you are reading stay yours.

[Chrome Web Store](https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc) (live, version 0.12.7, unlisted) · [Benchmarks](#benchmarks) · [Privacy](https://trina.app/privacy) · [한국어](README.ko.md)

</div>

<br>

<p align="center">
<a href="../docs/benchmarks/chrome-online-mind2web-20261129/charts/success-en@2x.png"><img src="../docs/benchmarks/chrome-online-mind2web-20261129/charts/success-en.svg" width="49%" alt="Success on 40 unseen Online-Mind2Web tasks: Aside 30, Trina AX in Chrome 30, Playwright MCP 28, ego lite 15. A 1–2 task gap is noise."></a>
<a href="../docs/benchmarks/chrome-online-mind2web-20261129/charts/speed-en@2x.png"><img src="../docs/benchmarks/chrome-online-mind2web-20261129/charts/speed-en.svg" width="49%" alt="Median seconds per task on the 14 tasks all four tools solved: Trina AX in Chrome 42.9, Playwright MCP 51.8, Aside 58.7, ego lite 257.1."></a>
</p>

<p align="center"><sub>Same AI, same prompt, same time, tasks we had never seen. <a href="#benchmarks">How we measured, and what to read with care</a></sub></p>

## Why people use it

Your work lives in the browser: the CRM you are signed in to, the supplier portal, the shared inbox, the
admin page of your shop. Most AI browsers open a fresh, empty browser, or take over the one you are looking at.
Trina AX in Chrome does neither. It works **in the Chrome you already have**, signed in as you, **out of your way**.

- *"Pull last month's invoices from the supplier portal and put them in a table."*
- *"Check our three competitors' pricing pages and tell me what changed."*
- *"Fill in this expense form from the receipts in my team folder."*

## What makes it different

**Every profile, in one conversation.** Work account in one profile, personal in another, a client's in a third?
The AI picks the profile for each step, in the same conversation: "check the order in my Work profile, then
reply from Support".

**Many tasks at once, in the background.** Each task gets its own window that never comes to the front.
We measured it: four tasks at once finished in the same time as one (20.6 s each, against about 82 s one after
another), and during the whole run the mouse pointer never moved, the front app never changed, and the tab the person
had open never lost focus. ([evidence](../docs/benchmarks/chrome-online-mind2web-20261129/README.md#background-work-four-tasks-at-once-your-screen-untouched))

**Works when the AI runs on a server.** The extension connects to your team's own Trina address, so it works for a hosted team
and for your own scheduled task at 7 am too, not only for an app on your desk.

**Every profile, with almost no clicks.** With your own Claude Code or Codex, a profile you add the extension to later
turns itself on: nothing to download again, nothing to press. With a team and the Trina AX desktop app open, Settings ›
AI browser lists every Chrome, Edge and Brave profile on your computer; **Connect all** opens each one and links it (no
team sign-in, no code, no names to type). A profile without the extension gets its store page: press **Add to Chrome**
there and it connects by itself.

**A side panel for every AI you use.** Click the icon (or Alt+Shift+T on a Mac, Ctrl+Shift+Y on Windows and Linux) and chat next to the page with Trina, or (on a Mac
with the desktop app) with your own Claude Code or Codex. Ask about the page you are on, add a screenshot, and let the AI work in that very tab.

**Finds that page you saw last week.** Ask "the pricing page I looked at on Tuesday" and the AI searches your browser
history, after you allow it once. Bank, payment and account pages are left out.

**One approval list for every app.** The first time any AI wants a new site, you get one card: Allow once, Always allow,
Deny. Always allow holds for that profile, for Trina and every connected app alike. Or turn on
"Allow all sites in this profile" and never be asked there again.

**Signs in like Claude.** Give it a password, a 2FA code or an API key in the chat and it types it where you asked,
on sign-in and settings pages too; what you gave shows as `[hidden key]` in the answer, the steps and the logs.

**Safe for a team.** It never reads cookies or saved site data, and never opens your team's own pages. Banking and
payment sites need your explicit OK. Connections and
"always allow" choices are recorded in the team's audit log, and a Stop button ends any task.

## How it compares

Four ways to let an AI use a browser, side by side. Sources were read on 2026-11-30; "?" means the vendor does not say,
not that it can't. Products change: check the linked pages.

| | **Trina AX in Chrome** | **Aside** | **ego lite** | **Claude in Chrome** |
|---|---|---|---|---|
| **Best for** | Teams who want any AI app to work in their own Chrome profiles, with shared approvals | People who want an all-in-one AI browser with its own agent | Developers driving a separate browser from a coding agent, for free | Claude subscribers who want Claude in their own Chrome |
| ***Where it runs*** | | | | |
| Your own Chrome, already signed in | ✓ Chrome, Edge, Brave | – its own browser app [A1] | – its own browser app; imports your Chrome setup [E1] | ✓ [C2] |
| Install | Chrome Web Store | Download, Mac and Windows [A1] | Download, Mac and Windows [E2] | Chrome Web Store [C3] |
| The AI can run on a server | ✓ [T1] | Partly: a Linux host can drive Aside on your Mac [A7] | ? | ? |
| ***Working beside you*** | | | | |
| Several profiles, picked per step in one task | ✓ [T1] | Partly: one profile per session [A5] | Partly: a profile is set when a space starts [E1] | ? [C2] |
| Works in the background, mouse and screen untouched | ✓ measured [B] | ✓ vendor says [A4] | ✓ vendor says [E1] | Partly: works in a visible Chrome window [C2] |
| Several tasks at once | ✓ measured: 4 at once took as long as 1 [B] | ? | ✓ vendor says [E1] | Partly: several tabs in one task [C1] |
| ***Which AI*** | | | | |
| From Claude Code | ✓ [T1] | ✓ through `aside mcp` (we used it) [A5] | ✓ [E1] | ✓ `claude --chrome` [C2] |
| From Codex | ✓ [T1] | ? any MCP app; Codex not named [A5] | ✓ [E1] | ? |
| Its own chat and side panel | ✓ Trina, plus Claude Code or Codex in the panel (Mac) [T2] | ✓ [A3] | – no own agent [E1] | ✓ [C1] |
| Finds pages from your browsing history | ✓ after you allow it [T2] | ✓ with memory on [A6] | Partly: memory "coming soon" [E1] | ? |
| ***Team and cost*** | | | | |
| Team approvals and audit log | ✓ per-profile site approvals, audit log [T1] | Partly: Enterprise controls who runs agents; credential use is logged [A2] | ? | Partly: admins turn it on or off and set site lists [C1] |
| Price | Free with your own Claude Code, Codex or Claude (Mac, Windows, Linux); team features need a Trina AX team (self-host free, [hosted plans](https://ax.trina.app/pricing)) | Free, $20, $200 a month, Enterprise [A2] | Free [E1] | Claude Pro, Max, Team or Enterprise plan [C1] |
| AI model | Your team's: Claude Code, Codex or an API key | Your ChatGPT or Claude plan, or an API key [A2] | Any agent you bring [E1] | Claude [C1] |
| ***Measured*** | | | | |
| Our 40-task test (same AI for all) | 30/40, 42.9 s | 30/40, 58.7 s | 15/40\*, 257.1 s | Not measured |
| Vendor's own published number | – | 99%: 297/300 Online-Mind2Web, GPT-5.5 [A4] [A8] | 93.5% on its own benchmark [E1] | None found |

✓ yes · Partly: with a limit · – no · ? the vendor does not say. \* ego lite timed out on 18 of 40 tasks on our Mac.
Claude in Chrome was not part of this test round: we compared tools an agent drives in separate lanes at the same time,
and did not run Claude in Chrome alongside them. Vendor numbers come from each vendor's own setup and cannot be compared
with ours.


<sub>Sources, read 2026-11-30.
[A1] [aside.com](https://aside.com) ·
[A2] [aside.com/pricing](https://aside.com/pricing) ·
[A3] [docs.aside.com](https://docs.aside.com/) ·
[A4] [Aside blog, 2026-06-25](https://aside.com/blog/how-we-built-the-sota-browser-agent-that-outperforms-fable) ·
[A5] [Aside developer docs](https://docs.aside.com/help/developers) and `aside mcp --help` ·
[A6] [Aside memory](https://docs.aside.com/help/memory) ·
[A7] [Aside devices](https://docs.aside.com/help/devices) ·
[A8] [at-inc/aside-benchmarks](https://github.com/at-inc/aside-benchmarks) ·
[E1] [lite.ego.app](https://lite.ego.app) and `ego-browser skill` ·
[E2] [citrolabs/ego-lite README](https://github.com/citrolabs/ego-lite) ·
[C1] [Getting started with Claude in Chrome](https://support.claude.com/en/articles/12012173-getting-started-with-claude-in-chrome) ·
[C2] [Claude Code: Chrome](https://code.claude.com/docs/en/chrome) ·
[C3] [Chrome Web Store: Claude](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn) ·
[T1] [Trina AX MCP: your browser profiles](../docs/site/agents/mcp-connector.md#your-browser-profiles) ·
[T2] [DEVELOPING.md](DEVELOPING.md) ·
[B] [our benchmark](../docs/benchmarks/chrome-online-mind2web-20261129/README.md)</sub>

## Benchmarks

We tested it the way you would want a vendor to: on tasks we had never seen, against the tools people actually compare
it with, and with the bad results left in.

The charts at the top, as numbers:

| 40 unseen tasks, 2026-11-29 | Solved | Median time, 14 tasks all solved | Cost (API prices) |
|---|---|---|---|
| Aside | **30/40** | 58.7 s | $11.29 |
| **Trina AX in Chrome** | 30/40 | **42.9 s** | $11.64 |
| Playwright MCP | 28/40 | 51.8 s | $14.06 |
| ego lite* | 15/40 | 257.1 s | $2.96 |

**In plain words:** as successful as the best browser tools we tried, and the fastest when they all succeed.

**How we measured.** 40 tasks from the public benchmark [Online-Mind2Web](https://huggingface.co/datasets/osunlp/Online-Mind2Web),
29 real websites, easy to hard. All four tools got the same AI (Claude Sonnet in Claude Code), the same prompt, the same
10 minutes per task, and ran at the same time; automation flags were off for all of them. Two judges (Claude Opus and
Claude Sonnet) read every run, and a task counts only when **both** say it was done.

**Read with care.**
- 40 tasks is a small sample: a gap of 1–2 tasks is noise. Aside, Trina and Playwright MCP are on the same level.
- \* ego lite did not run properly on our Mac (18 of 40 tasks timed out). Treat its row as our setup, not ego's best.
- Aside reports 99% (297/300 Online-Mind2Web tasks) on its own setup, with its own agent and GPT-5.5 ([blog](https://aside.com/blog/how-we-built-the-sota-browser-agent-that-outperforms-fable), [benchmark repo](https://github.com/at-inc/aside-benchmarks)). That is a different test; it cannot be compared
  with these numbers.

Every task, judge's reason, script and result file: [docs/benchmarks/chrome-online-mind2web-20261129](../docs/benchmarks/chrome-online-mind2web-20261129/README.md).

## Install

1. **Chrome Web Store:** [Trina AX in Chrome](https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc)
   (version 0.12.7, unlisted: open it from this link). It updates itself and also installs in Edge and Brave.
2. **As a developer, install it by hand:** build it ([DEVELOPING.md](DEVELOPING.md#build)), open `chrome://extensions`,
   turn on **Developer mode**, **Load unpacked** and pick `chrome-extension/dist`.

Use it with your own Claude Code, Codex or Claude app (no team, no account), or with a Trina AX team, hosted or on your
own server. The extension itself is free.

## Quick start

**With Claude Code, Codex or Claude, no team (Mac, Windows, Linux).** Click the extension's icon and press
**Download the installer**. A page opens with the two or three buttons to press on your computer:

- **Mac:** open the downloaded `.dmg`, double-click **Trina AX Setup**, choose **Open**.
- **Windows:** open the downloaded `.exe` (if Windows says it protected your PC: **More info › Run anyway**). No
  administrator rights needed; it shows up in Settings › Apps.
- **Linux:** open the downloaded `.deb` (or `.rpm` on Fedora and openSUSE) in your Software app and press **Install**.

The page notices by itself when it is done. If your AI app was open, quit it completely and open it again, then ask:
*"Open example.com in my Chrome and summarize it."* The first time the AI needs a site, a small window in that profile
asks you. Your other profiles that have the extension turn themselves on (within a minute, or when you open them); a
profile you add the extension to later does the same, with nothing to download again. **Connect all profiles** in the
popup opens the store page in the profiles that do not have the extension yet. To stop asking about sites everywhere,
tick **Allow all sites in all my profiles** (banking and payment sites still ask). Nothing goes to Trina: page text and
screenshots go only to the AI app that asked.

What the installer changes, and only that (each file is listed in its **Details**): one program in your own folder
(`~/.trina-chrome`, or `%LOCALAPPDATA%\trina-chrome` on Windows; `/opt/trina-chrome` from the Linux package), its
registration with your browsers, and an entry named `trina-chrome` in Claude Code (`claude mcp add --scope user`; in
`$CLAUDE_CONFIG_DIR` when that is set), Codex (`codex mcp add`; in `$CODEX_HOME` when set) and the Claude app's
settings (a backup first), each only when it is there. Claude Code and Codex also get a short guide on when to use your
Chrome, a skill named `trina-chrome` (`~/.claude/skills/trina-chrome`, `~/.agents/skills/trina-chrome`); a folder of
that name you made yourself, or the skill once you edit it, is never changed or removed. `install --no-skill` from a
terminal leaves it out (and takes away the one it added); `install` without it brings it back.

For developers, the same from a terminal (Mac, Linux):

```sh
curl -fsSL https://trina.app/chrome/<version>/install.sh | sh
```

To set up only one app, add `-s -- --only claude` (or `codex`, `claude-desktop`) after `sh`; `--dry-run` says what it
would change.

**In Trina.** With the desktop app (Mac, Windows, Linux): Settings › AI browser › **Connect all** (a profile without the
extension opens its store page and connects by itself once you add it there). Without the app: open your team in the
profile, click the extension's icon, **Connect**. Then just ask in any chat: *"In my Work profile, open our CRM
and list today's new leads."*

**In Claude Code.** Copy your address from Settings › Trina AX MCP (it ends in `/mcp`):

```sh
claude mcp add --transport http --scope user trina https://<your-team>/mcp
```

Run `/mcp`, sign in, and tick **Use my browser profiles**. Then ask: *"Use my Personal profile to find …"*.

**In Codex.**

```sh
codex mcp add trina --url https://<your-team>/mcp
codex mcp login trina    # if the sign-in page does not open by itself
```

Tick **Use my browser profiles** when you sign in. Codex asks before each browser step; for `codex exec`, where nobody
is there to answer, add this to `~/.codex/config.toml` (new sites still ask you on the Trina page):

```toml
[mcp_servers.trina]
default_tools_approval_mode = "approve"
```

More: [Trina AX MCP › Your browser profiles](../docs/site/agents/mcp-connector.md#your-browser-profiles).

## Privacy

- With a team, the extension talks only to your own team's Trina address. With Claude Code, Codex or Claude, it talks
  only to the small program on your computer, which passes it to the AI app that asked. It sends nothing to us.
- What the AI needs for your request (a page's text, a screenshot) goes to the AI provider you (or your team) chose, only
  to answer you.
- It never reads cookies or saved site data; it types a password or key only when you give it one, where you asked.
- Browser history is used only after you allow it, and you can switch it off in Settings › AI browser.

Full policy: [trina.app/privacy](https://trina.app/privacy) (section "Trina AX in Chrome").

## Remove it

Click the extension's icon › **Stop using with Claude Code · Codex** › **Remove from this computer**: it removes the
program, its registration with your browsers, its entry and skill in your AI apps, and nothing else. Then remove the extension
in `chrome://extensions`. Also possible: on a Mac, open the installer again and choose **Remove**; on Windows, Settings ›
Apps › **Trina AX for Claude Code and Codex** › Uninstall; on Linux, remove the package `trina-chrome` in your Software
app (press **Remove from this computer** in the extension first: removing the package alone leaves the entries and the
skill in your AI apps); from a terminal, `~/.trina-chrome/bin/trina-chrome uninstall`.

## For IT teams

The installer needs no administrator rights on a Mac or on Windows; the Linux package installs like any package.
Chrome runs the program only for this extension's id (`pfalalpmbomdafcmobbjlgekhdfjepmc`); it opens no network port.
If your Chrome policies block it, allow the native messaging host `com.mycel.chrome_local`
(`NativeMessagingAllowlist`), and per-user hosts (`NativeMessagingUserLevelHosts`) on a Mac and on Windows, where it is
registered for the person (Windows: `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.mycel.chrome_local`;
Mac: `~/Library/Application Support/Google/Chrome/NativeMessagingHosts`). With AppLocker or similar, allow
`%LOCALAPPDATA%\trina-chrome\bin\trina-chrome.exe` (signed by Trina Inc.).

## Limits

- While the AI works, Chrome shows its own "started debugging this browser" bar. It is Chrome's safety notice and
  cannot be hidden; closing it stops every task.
- Apps connected over Trina AX MCP (Claude Code, Codex) cannot run their own scripts in pages or read network
  responses.
- Phones, guests and restricted chats never use your browser.
- Sites' own rules about automation are yours to follow.

## For developers

How it works, building, testing, guards and releases: [DEVELOPING.md](DEVELOPING.md).
Licence: AGPL-3.0-only, like the rest of [Trina AX](../README.md).
