<div align="center">

<picture><source media="(prefers-color-scheme: dark)" srcset="../editions/trina/branding/logo/mark-dark.svg"><img src="../editions/trina/branding/logo/mark-light.svg" width="56" alt="Trina AX logo"></picture>

<h1>Trina AX in Chrome</h1>

<b>Your AI works in your real Chrome. Every profile, every account.</b><br>
Ask from Trina, Claude Code, Codex or Chrome's side panel. It works in its own background windows,<br>
so your mouse, your keyboard and the tab you are reading stay yours.

[Chrome Web Store](https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc) (live after Google's review) · [Benchmarks](#benchmarks) · [Privacy](https://trina.app/privacy) · [한국어](README.ko.md)

</div>

<br>

<img src="../docs/benchmarks/chrome-online-mind2web-20261129/charts/success-en.svg" width="100%" alt="Success on 40 unseen Online-Mind2Web tasks: Aside 30, Trina AX in Chrome 29, Playwright MCP 28, ego lite 15. A 1–2 task gap is noise.">

<img src="../docs/benchmarks/chrome-online-mind2web-20261129/charts/speed-en.svg" width="100%" alt="Median seconds per task on the 14 tasks all four tools solved: Trina AX in Chrome 42.9, Playwright MCP 51.8, Aside 58.7, ego lite 257.1.">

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
reply from Support". Claude in Chrome works inside the one profile it is installed in.

**Many tasks at once, in the background.** Each task gets its own window that never comes to the front.
We measured it: four tasks at once finished in the same time as one (20.6 s each, against about 82 s one after
another), and during the whole run the mouse pointer never moved, the front app never changed, and the tab the person
had open never lost focus. ([evidence](../docs/benchmarks/chrome-online-mind2web-20261129/README.md#background-work-four-tasks-at-once-your-screen-untouched))

**Works when the AI runs on a server.** The extension connects to your team's own Trina address, so it works for a hosted team
and for your own scheduled task at 7 am too, not only for an app on your desk.

**Connect every profile with zero clicks.** With the Trina AX desktop app open, Settings › Browser lists every Chrome,
Edge and Brave profile on your computer. **Connect all** links them: no sign-in per profile, no code, no names to type.

**A side panel for every AI you use.** Click the icon (or Alt+Shift+T) and chat next to the page with Trina, or (on a Mac
with the desktop app) with your own Claude Code or Codex. Ask about the page you are on, add a screenshot, and let the AI work in that very tab.

**Finds that page you saw last week.** Ask "the pricing page I looked at on Tuesday" and the AI searches your browser
history, after you allow it once. Bank, payment and account pages are left out.

**One approval list for every app.** The first time any AI wants a new site, you get one card: Allow once, Always allow,
Deny. Always allow holds for that profile, for Trina and every connected app alike. Or turn on
"Allow all sites in this profile" and never be asked there again.

**Safe for a team.** It never types passwords or card numbers (it asks you), never reads cookies or saved site data, and
never opens sign-in or account-security pages. Banking and payment sites need your explicit OK. Connections and
"always allow" choices are recorded in the team's audit log, and a Stop button ends any task.

## Benchmarks

We tested it the way you would want a vendor to: on tasks we had never seen, against the tools people actually compare
it with, and with the bad results left in.

The charts at the top, as numbers:

| 40 unseen tasks, 2026-11-29 | Solved | Median time, 14 tasks all solved | Cost (API prices) |
|---|---|---|---|
| Aside | **30/40** | 58.7 s | $11.29 |
| **Trina AX in Chrome** | 29/40 | **42.9 s** | $11.64 |
| Playwright MCP | 28/40 | 51.8 s | $14.06 |
| ego lite* | 15/40 | 257.1 s | $2.96 |

**In plain words:** as successful as the best browser tools we tried, and the fastest when they all succeed.

**And now cheaper.** After this run, [PR #810](https://github.com/trina-app/trina-ax/pull/810) made a click on the same
page return only what changed. On the diagnosis set (40 other tasks, two runs each) Trina's cost fell **30%, from $9.00
to $6.31**, with success unchanged within run noise. Aside cost $8.52 on that same set.

<img src="../docs/benchmarks/chrome-online-mind2web-20261129/charts/cost-en.svg" width="100%" alt="Cost per 40 tasks on the diagnosis set: Trina before PR #810 $9.00, after $6.31, Aside $8.52.">

**How we measured.** 40 tasks from the public benchmark [Online-Mind2Web](https://huggingface.co/datasets/osunlp/Online-Mind2Web),
29 real websites, easy to hard. All four tools got the same AI (Claude Sonnet in Claude Code), the same prompt, the same
10 minutes per task, and ran at the same time; automation flags were off for all of them. Two judges (Claude Opus and
Claude Sonnet) read every run, and a task counts only when **both** say it was done.

**Why you can trust these numbers more than our first ones.** Our first test, on 30 tasks, said Trina was ahead (24/30
against Aside's 23). But we had tuned Trina on those very tasks. So we drew 40 new ones and ran everything again: Trina
came **last** (21/40). We found the causes on a separate set (the AI was shown about 8 times less of each page than
with Playwright MCP), fixed them without touching anything task-specific, and only then ran the 40-task set above,
which nobody had opened. Its fingerprint was written down before the first change.

**Read with care.**
- 40 tasks is a small sample: a gap of 1–2 tasks is noise. Aside, Trina and Playwright MCP are on the same level.
- \* ego lite did not run properly on our Mac (18 of 40 tasks timed out). Treat its row as our setup, not ego's best.
- Aside reports 99% (297/300 Online-Mind2Web tasks) on its own setup, with its own agent and GPT-5.5 ([blog](https://aside.com/blog/how-we-built-the-sota-browser-agent-that-outperforms-fable), [benchmark repo](https://github.com/at-inc/aside-benchmarks)). That is a different test; it cannot be compared
  with these numbers.
- The final set ran before PR #810; the cost drop was measured on the diagnosis set.

Every task, judge's reason, script and result file: [docs/benchmarks/chrome-online-mind2web-20261129](../docs/benchmarks/chrome-online-mind2web-20261129/README.md).

## Install

1. **Chrome Web Store:** [Trina AX in Chrome](https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc)
   (the link works once Google's review is done). It also installs in Edge and Brave.
2. **Until then, install it by hand:** build it ([DEVELOPING.md](DEVELOPING.md#build)), open `chrome://extensions`,
   turn on **Developer mode**, **Load unpacked** and pick `chrome-extension/dist`.

You need a Trina AX team, hosted or on your own server. The extension itself is free.

## Quick start

**In Trina.** On a Mac with the desktop app: Settings › Browser › **Connect all**. Anywhere else: open your team in
the profile, click the extension's icon, **Connect**. Then just ask in any chat: *"In my Work profile, open our CRM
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

- The extension talks only to your own team's Trina address. It sends nothing to us or to anyone else.
- What the AI needs for your request (a page's text, a screenshot) goes from your team's server to the AI provider your
  team chose, only to answer you.
- It never reads cookies or saved site data, and never types passwords or card numbers.
- Browser history is used only after you allow it, and you can switch it off in Settings › Browser.

Full policy: [trina.app/privacy](https://trina.app/privacy) (section "Trina AX in Chrome").

## Limits

- While the AI works, Chrome shows its own "started debugging this browser" bar. It is Chrome's safety notice and
  cannot be hidden; closing it stops every task.
- Connecting profiles from the desktop app works on Mac for now; Windows is coming soon. Elsewhere, connect each
  profile from the extension's icon.
- Apps connected over Trina AX MCP (Claude Code, Codex) cannot run their own scripts in pages or read network
  responses.
- Phones, guests and restricted chats never use your browser.
- Sites' own rules about automation are yours to follow.

## For developers

How it works, building, testing, guards and releases: [DEVELOPING.md](DEVELOPING.md).
Licence: AGPL-3.0-only, like the rest of [Trina AX](../README.md).
