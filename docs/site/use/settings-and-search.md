---
title: Settings and search
description: Your account menu, the Settings window, notifications, deleting your account, and ⌘K search across chats, conversations and people, messages, projects, files, skills and more.
---

Everything about your own account is one click away: your photo at the bottom of the bar on the left.

## The account menu

Click your photo at the bottom of the bar on the left. On a phone, open the **Me** tab.

![The account menu: your name, username and role, then Set your status, Settings and Sign out](../images/settings/account-menu.webp "The account menu")

| Item | Does |
|---|---|
| **Set your status** | A short status with an emoji, shown next to your name |
| **Settings** | Opens the Settings window, at your profile |
| **Sign out** | Ends this session |

Your usage is in **Settings › Usage**, and chats you deleted are in **Deleted history**, in the **⋯** menu next to **Trina history** in your Trina
list (on a phone, at the bottom of the **☰** menu on the **Trina** tab).

### Switching teams

In the desktop app, click your team's logo at the top of the bar on the left and pick **Switch
team**: it lists your teams, the same as the app's **Team** menu (⌘1–9). In the phone app it is in the **Me** tab, under
your team. In a web browser each team has its own address, so there is nothing to switch.

## The Settings window

Settings opens as a window over the page you are on. Links such as `/settings/usage` open it at that section.
Everything in it is just for you; what applies to the whole team is in Admin.

| Group | Sections |
|---|---|
| **Account** | Profile, Security & devices, Usage, Memory, Allowed for Trina (and Browser, see below) |
| **Connections** | Connectors, AI providers (when the team lets members add their own accounts), Trina AX MCP, Dev environment sites (when the dev environment is on for you) |
| **App** | Notifications, Apps, About |

A [guest](guests.md) sees only their own sections, such as Profile and Notifications. A guest who uses their own sign-in connects their Claude or ChatGPT account in **AI providers**.

**Connectors** holds your connections to other services: Google Drive, Gmail and the other Google apps, Slack, and the
listed services. Open one to connect it, see what the AI may do with it, or disconnect it; **Connectors** above its name
(on a phone **‹ Connectors**) goes back to the list. Older links such as `/connectors` open it too. See
[MCP connections](mcp.md).

:::steps
#### Find a section
Pick a section on the left, or type in **Search settings**.

#### Change what you need
Profile, language (English, 한국어, Bahasa Indonesia, 日本語, Español or 简体中文), theme (light, dark or the system's, in Profile), your default engine, notifications and more.

#### Close it
Press **Esc** or choose **✕**. You are back where you were.
:::

![The Settings window: sections on the left, the Profile section on the right with photo, name, job title, email, username, role, Delete account and language](../images/settings/settings.webp "The Settings window")

**Allowed for Trina** lists what you picked **Always allow** for on a confirmation card, and the folders you
allowed new files in from conversations. Delete one and you are asked again next time.

**Browser** (in the desktop app, and on the web while **Allow all websites** is on) has **Allow all websites**. When it is on, the AI opens public websites without asking when you ask it, in your chats and in conversations. Scheduled tasks still ask. Addresses with long hard-to-read strings or a long query still ask, but that catches obvious tokens only: a hidden instruction in a document, page or conversation message can make the AI send anything it can read to any site. You can also turn it on from an address card ("Allow all websites (turn off in Settings)"). In the desktop app the same switch covers the app's own browser, which asks once more in its own window. The section is there while your team allows it.

On a phone, Settings fills the screen. The section list comes first, and **←** goes back to it.

![The Me tab on a phone: your name, Activity, your status, then the Settings sections](../images/settings/me-phone.webp "The Me tab on a phone")

![Settings on a phone: the Profile section full screen, with a back arrow and a close button](../images/settings/settings-phone.webp "Settings on a phone")

## Notifications

**Settings › Notifications** chooses what reaches you: messages in conversations (direct messages, group chats and
mentions, every new message, or nothing), replies in your threads, **Do not disturb** hours, scheduled tasks,
connections, team skills, **Chats shared with me** and **Sharing** (a file shared with you by name, or someone
asking to open your file, chat or project). Under **Phone**, **Phone notifications only when I'm away** keeps
your phone quiet while you use Trina on a computer. **This device** has the sound and, in a browser, **Browser
notifications**.

For the owner and admins, **Phone › Phone notifications** chooses where the whole team's phone notifications go:
**Trina AX push (default)**, **Off**, or **Custom**, the address of your own push service for your own build of the
phone app. Notifications on a phone never hold file or conversation content.

![Settings › Notifications for the owner: the Phone section with Phone notifications only when I'm away and Phone notifications set to Trina AX push (default), then This device](../images/settings/notifications.webp "Notifications")

### One conversation's notifications

Each conversation can have its own level, like muting one group chat on your phone:

1. Open the conversation in **Chats**.
2. Press the bell at the top right, next to **✦** and **⋯**. On a phone, press **⋯** at the top and choose
   **Notification settings**.
3. Under **Notify me about**, pick one: **Default (from settings)** (it shows what that gives this conversation now),
   **All messages**, **Mentions only** or **Off**.

The tick moves to your choice at once, and at **Off** the bell is crossed out.

![A conversation's bell pressed: Notify me about, with Default (from settings) · Mentions only ticked, All messages, Mentions only and Off](../images/settings/room-notify.webp "One conversation's notifications")

Channels are at **Mentions only** unless you change them, direct messages and group chats at **All messages**. At
**Mentions only** a new message makes the conversation's name bold but adds no number, in the list, on **Chats** or on
the app icon; a message that mentions you shows **@** and counts. At **Off** the number is grey and counts nowhere.

## Two-step verification

Owners and admins confirm it's them before they change team settings, so a stolen password alone can't change who has
access to what. Members are never asked, and signing in never asks: not at sign-up, not during the first setup, not when
you connect the team's first AI. On teams Trina hosts this is always on. On a server your company runs itself, the
person who runs it decides ([`MYCEL_ADMIN_STEP_UP`](../reference/environment.md)).

### When you're asked

- **Opening Admin.** The first time on a device, a card says **Confirm it's you before changing team settings** in place
  of the page. After you confirm, the page opens.
- **A team setting changed from somewhere else**, such as adding a program for everyone, or changing your own password
  (owners and admins only). The same card opens first, then you try again.
- **Once per device for 30 days.** After a check, that browser or app doesn't ask again for 30 days. On a computer other
  people use, tick **This is a shared computer (ask again next time)**.

### Ways to confirm

| Way | What you do |
|---|---|
| **Use a passkey** | Touch the fingerprint sensor, look at the camera or enter your screen lock (Touch ID, Face ID, Windows Hello), or use a phone nearby or a security key. The first time, the passkey is made in the same tap (your password once if it's your first way). |
| **Text me a code** | On teams Trina hosts, when the card offers it. Pick your country, type your number as you'd dial it at home, and enter the 6-digit code Google texts you. |
| **Use an authenticator app** | Under **Other ways**. Scan the QR code with Google Authenticator or Microsoft Authenticator, then type the 6-digit code it shows. |
| **Confirm with Google** | Under **Other ways**, in a web browser. It counts when your Google account uses its own 2-Step Verification. |
| **Use a recovery code** | Ten codes are shown once, right after your first way: copy, download or print them. Each works once. |

A passkey belongs to the device or password manager that made it and to this team's address. If the device or app you
use can't make one, the card starts with the next way. After several wrong codes, codes wait for a few minutes; a
recovery code and the other ways still work, and so does everything else in the app.

### Manage your ways

**Settings › Security & devices › Two-step verification** (owners and admins) lists what you have:

- **Passkeys**: each by name and when it was last used, with **Remove**. **Add** makes another one.
- **Text message**: your number as "•••• 1234", with **Change number** and **Remove**.
- **Authenticator app**: **Add** or **Remove**.
- **Google 2-Step Verification**: counts by itself when you sign in with Google and Google asks for its own second step.
- **Recovery codes**: how many are left, and **Make new codes** (the old ones stop working).
- **Trusted devices**: the devices that don't ask now, and **Forget all**.

Keep more than one way, so a lost phone never locks you out of Admin. Adding a way asks you to confirm again if your last
check was more than 10 minutes ago. Removing a way ends the devices it trusted: they ask again next time. If a passkey or
your number is the only way you have, add another one before you remove it.

### If you lost every way

You can still sign in and use everything except Admin.

- **An admin:** ask the team owner. In **Admin › Members & invites**, the owner opens your row's menu and chooses
  **Reset two-step verification**, with their password. Your ways, recovery codes and trusted devices are removed and
  you're signed out everywhere; the next time you open Admin, you set up a new way.
- **The owner:** on a team Trina hosts, contact hosting support; they check it's you before anything is reset. On a
  server your company runs, ask the person who runs it.

## Delete your account

**Settings › Profile › Delete account** deletes your account in this team 7 days after you ask, with your password. The
page says the date, what is deleted, what moves to the team owner's archive and what stays with the team. Until then you
can keep using your account and press **Keep my account**. The team owner and the admins are told; they can delete it
sooner but cannot stop it. The owner's own account cannot be deleted here: hand the team over first.

![Settings › Profile › Delete account: the date it will be deleted, what is deleted, what moves to an archive, what stays with the team, and a Delete my account button](../images/settings/delete-account.webp "Delete account")

## Search with ⌘K

Press **⌘K** (Ctrl+K on Windows), or choose **Search** under **Ask Trina**.

![The search window: a search box, type tabs from All to Apps, and quick actions](../images/search/palette.webp "Search")

- **Tabs** narrow the search: All, Chats, History, Projects, Files, Skills, Scheduled and Apps.
- **With nothing typed**, it shows what needs your attention, your recent chats and projects, and quick actions such as **Ask Trina**.
- **Conversations and people** by name come first on the All tab: type part of a name, or a Korean name's initial consonants ("ㄱㅈ" finds "견적"). A conversation opens. A person opens your 1:1 chat with them; if you have none yet, the new-chat list opens with them ticked, and the chat starts only when you press its button.
- **Messages** in your conversations (channels, direct messages and group chats) are found on the All tab, after your chats: who wrote it, where, when and the words around what you typed. Only what you would see by opening that conversation now is found. Choose one to open the conversation at that message (a reply opens its thread); **Jump to recent** takes you back to the newest. Part of a word works too: "견적" finds "견적서를".
- **Files sent in conversations** are found by name on the All and Files tabs, after your team's files: the file, who sent it, where and when. Only files of messages you can see are found. Choose one to open the conversation at the message it was sent with.
- **Every word counts**, in any order: "견적서 보내" finds "견적서를 보내드렸어요" in messages, chats and file names.
- **Keys:** ↑ and ↓ move, Enter opens, ← and → change the tab, Esc closes.
- **Chips** under the box narrow the messages and files found: **This conversation** (when you opened search in a conversation), **Sent by me** and **Mentions me**. Typing `from:me` or `mentions:me` does the same.
- **Ask Trina: “…”** is the last row once you type (the first on a phone). Choose it, or press **⌘Enter** (Ctrl+Enter) from any row, and a new chat of your own starts with what you typed. Trina looks in your past chats, your conversations and your files and answers with links, for example “where did we talk about the Q4 quote?”. Enter still opens the top result.

| Keys | What they do |
| --- | --- |
| **⌘K** (Ctrl+K) | Open search, anywhere. |
| **⌘Enter** (Ctrl+Enter) with text typed | Ask Trina with it, in a new chat of your own. |
| **⌘F** (Ctrl+F) in a channel, direct message, group chat or thread | Open search with **This conversation** on. The conversation's **⋯** menu has **Search in this conversation** too. |
| **⌘F** (Ctrl+F) in an AI chat, the file viewer, or with a file or artifact open beside the page | Find on the page, as before. |
| **⌘F** (Ctrl+F) anywhere else | The same as ⌘K. |
| **⌘F** again while search is open | Back to the search box, its text selected. To find on the page, use **Edit › Find…** in the desktop app. |

![Search finding a word in a message: who wrote it, in which conversation, and when](../images/search/messages.webp "Search finds messages too")

## Trina finds your past chats

Ask Trina about an earlier chat (“what did we decide about the logo last week?”, “where did we talk about the supplier price?”) and it searches your own chats and the shared chats you can open now. It answers with each chat's title and date, the lines that match, and a link that opens the chat at that message. It never searches anyone else's private chats, admins' included. In a shared chat, a chat some people there cannot open is shown only after you allow it on the card.
