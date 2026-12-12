---
title: Google apps
description: Connect your Google Drive, Gmail, Google Calendar, Docs and Sheets so the AI can use them, and what an admin sets up first on a server you run yourself.
---

Google Drive, Gmail, Google Calendar, Google Docs and Google Sheets are built into Trina AX. Each person connects their
own Google account, once per app, and the AI uses it only in that person's chats, with that person's Google
permissions.

There is nothing to copy or paste: you sign in at Google.

## Connect a Google app (everyone)

:::tip
**What you need**

- Your Google account (a company Google Workspace account or a personal Gmail account), signed in in your browser.
:::

:::steps
#### Open the app in Connectors
1. Choose your photo at the bottom of the bar on the left, then **Settings**.
2. In the list on the left, choose **Connectors**.
3. Under **Discover**, choose the app, **Gmail** for example. (Type its name in **Search apps** if you don't see it.)

The app's page opens. It says what the AI can do there and lists every tool; a pencil marks the tools that change
something. **Connect** is at the top right.

![Gmail's page in Settings › Connectors for a member: Just for you, Connectors › Gmail, the Connect button at the top right, what the AI does with Gmail, and its tools](../images/connect/google-member-connect.webp "Gmail, before you connect")

#### Choose Connect
A new window opens (in the desktop app, in your browser). On a team hosted by Trina it first shows Trina's start page,
which names your team and says what Trina AX may do: choose **Continue to Google**. Then Google's own sign-in page
opens. If you are signed in to more than one Google account, Google asks which one: pick the one you mean.

#### Pass Google's warning
While Google is still reviewing Trina's Google app, Google shows **Google hasn't verified this app** before the
permissions. It is Google's notice about the review, not a problem with your account. It takes two clicks:

1. Choose **Advanced** under the text.

   ![Google's warning page: Google hasn't verified this app, with the Advanced link marked](../images/connect/google-warning-1-en.webp "First click: Advanced")

2. Choose **Go to Trina AX (unsafe)** at the bottom of the text that opens.

   ![The text under Advanced: Continue only if you understand the risks, with the Go to Trina AX (unsafe) link marked](../images/connect/google-warning-2-en.webp "Second click: Go to Trina AX (unsafe)")

A company on Google Workspace can skip this warning for everyone by using its own Google app: see
[Which Google sign-in](#which-google-sign-in) below.

#### Keep every box ticked
Google shows a page that names Trina AX and lists what it may do, one line per permission, such as "Read, compose and
send emails". Some lines have a box. Keep **every** box ticked and choose **Continue**. A sign-in with a box unticked
is refused: "Some permissions were not ticked. Connect again and keep every box ticked."

#### Confirm the account
In a browser, the tab Google opened says **Connected**: close it and go back to the first tab. In the desktop app,
check the account shown ("Connect this account?") and choose **Connect this account**. The page now says
**Connected** at the top right and **Connected as** your address under the name.

![Gmail's page after connecting: Connected at the top right with a ⋯ menu, and Connected as bob@acme.example.com under the name](../images/connect/google-member-connected.webp "Gmail, connected")
:::

Reading is free. Before the AI sends a mail, adds an event or edits a document, it shows a card with everything it will
do, and waits for your yes. On the card, or in the app's **Settings** (its **⋯** menu), you can choose **Always allow**
instead of **Ask me first**. Google Drive only reads: it never changes, moves or sends anything.

### If you see "Ask admin to add it"

The app isn't set up on your team yet. Choose **Ask admin to add it**: the owner and the admins get a notice, and you
hear back when you can connect.

![Google Drive's page in Settings › Connectors for a member: Ask admin to add it in place of Connect, what the AI does with Drive, and its three tools](../images/connect/google-member-ask.webp "Ask admin to add it")

## A shared Google account for the team (admins)

A shared mailbox or calendar, such as `sales@acme.com`, can be connected once for the people who need it, like a
shared mailbox in Gmail that several people open. They use it in their chats without connecting their own.

:::steps
#### Open the Google app in Admin
Choose your team's logo at the top of the bar on the left, then **Admin › Connected apps**, and choose the Google app
(Gmail, for example). Scroll down to **Team settings**. The row **Shared Google account** has **Connect for the team**
on its right.

![Gmail's Team settings in Admin › Connected apps: Who can use it, then Shared Google account with the Connect for the team button, then Google APIs](../images/connect/google-team-row.webp "Team settings › Shared Google account")

#### Sign in with the shared account
Choose **Connect for the team**. The dialog **Share a Gmail account with the team** opens. Choose **Continue with
Google** and sign in at Google with the shared account, not your own. Keep every box ticked, as above, then check the
account and choose **Connect this account**.

![The Share a Gmail account with the team dialog: sign in with the Google account the team will use, the Continue with Google button, and Cancel](../images/connect/google-team-dialog.webp "Share a Gmail account with the team")

#### Choose who uses it and save
Under **Who can use it**, pick everyone, groups or people, and choose **Save**. Nobody uses it until you save; closing
the dialog before that removes it again. The row then shows the account, who uses it and who connected it, with a
**⋯** menu: **Change people**, **Reconnect** and **Remove**.
:::

Google Drive has **Shared with the team** in the same place: **Share a Google Drive with the team** connects one
Google account and lets you choose its folders; the people you pick use them in their chats.

From a chat it works the same way: when an owner or admin asks the AI to connect Google Drive or Gmail (or
Calendar, Docs or Sheets), its card also has **Connect for the team**, which opens this same dialog. Members get a card with
**Connect my Gmail**, which opens their own page for it. Someone who already uses a shared account, or a Drive shared with them, is told it is connected,
with nothing to connect.

## Set up the Google apps (admins of a server you run yourself)

On a team hosted by Trina, Google sign-in is ready: nothing to set up. On a server your company runs itself, an admin
makes a Google sign-in app once in Google Cloud and adds it in **Admin › Connected apps**.

:::tip
**What you need**

- A **public https address** for your team's server (people come back to it from Google). Until it has one, the Google
  apps show "Needs this server's public address first." Whoever runs the server sets it: see
  [Configuration](../operate/configuration.md).
- A **Google Cloud project**, the **APIs** each app needs switched on, and a **sign-in client** of type
  **Web application**.
- From Google Cloud: the client's **JSON file** (or its **Client ID** and **Client secret**).
- For Google Cloud: the **return addresses** Trina AX shows, one for Google Drive and one for the other four apps.
:::

![Gmail's page in Admin › Connected apps on a server without a public address: Not set up, Needs this server's public address first, and under Team settings the Google API to switch on](../images/connect/google-admin-gmail.webp "Gmail, not set up yet")

:::steps
#### Make the app in Google Cloud
Follow [In Google Cloud](google-own-app.md#in-google-cloud) on the company-app page: a project, the APIs, the app's name
and audience (**Internal** for a Google Workspace company; otherwise **External** with test users), the permissions,
and a **Web application** client.

#### Add the return addresses
Under the client's **Authorized redirect URIs**, add the addresses each app's **Set up** dialog shows, with its copy
button:

```
https://<your team address>/api/integrations/google-drive/callback
https://<your team address>/api/integrations/google-apps/callback
```

#### Upload the file in Trina AX
In **Admin › Connected apps**, open **Google Drive** and choose **Set up**. Upload the JSON file you downloaded, or
paste the **Client ID** and **Client secret**, and save. Then open Gmail, Google Calendar, Docs and Sheets one by one,
choose **Set up** and turn on **Use the same Google app as Google Drive**: nothing else to upload.
:::

Each app's page lists, under **Google APIs**, the APIs to switch on for it:

| App | Google APIs to enable |
|---|---|
| Google Drive | Google Drive API |
| Gmail | Gmail API |
| Google Calendar | Google Calendar API |
| Google Docs | Google Docs API, Google Drive API |
| Google Sheets | Google Sheets API, Google Drive API |

The Gmail, Calendar, Docs and Sheets apps run on Linux servers. On the Mac app their pages say "Not on your team's
server yet".

## Which Google sign-in

There are two ways to sign in to Google. Your team uses one of them for all five Google apps.

| | Trina's sign-in | Your company's own Google app |
|---|---|---|
| Who can connect | Any Google account: a company Google Workspace account or a personal Gmail account | Only accounts of your company's Google Workspace |
| Setup | None on a team hosted by Trina | About 15 minutes, once, by an IT admin: [Use your company's own Google app](google-own-app.md) |
| Google's screen | **Google hasn't verified this app** while Google reviews Trina's app: [two clicks](#connect-a-google-app-everyone) | Your company's app name, no warning |
| How many people | Limited by Google while the review runs | No limit |

Start with Trina's sign-in. If your company is on Google Workspace and you want no warning, or Google says the app has
reached its limit, switch to your company's own app. People then connect Google again once.

## Problems

| What you see | What to do |
|---|---|
| **Some permissions were not ticked. Connect again and keep every box ticked.** | Connect again and leave every box on Google's screen ticked. |
| **Google asked you to sign in again.** | Choose **Reconnect** on the app's page. This happens after a password change, or when your company's admin removed access. |
| **`redirect_uri_mismatch`** on Google's page (self-run servers) | A return address in Google Cloud differs from the one Trina AX shows. Copy it again from the **Set up** dialog. |
| **"This app is blocked"** or **`admin_policy_enforced`** | Your company's Google admin limits which apps may use Google accounts. Ask them to trust the app: see [Trust the app in the Admin console](google-own-app.md#optional-trust-the-app-in-the-admin-console). |
| **Google hasn't verified this app** | With Trina's sign-in: choose **Advanced**, then **Go to Trina AX (unsafe)** ([pictures](#connect-a-google-app-everyone)). With an app your admin made in Testing: choose **Advanced** › **Go to …** only if your admin made it, or ask them to make it **Internal**. |
| **Access blocked** or Google says the app has reached its user limit | Trina's sign-in has reached Google's limit while the review runs. An admin switches the team to [your company's own Google app](google-own-app.md). |

Full details for developers and operators: [Google apps](../../GOOGLE-APPS.md) and [Google Drive](../../GOOGLE-DRIVE.md).
