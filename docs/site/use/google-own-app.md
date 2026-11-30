---
title: Connect Google with your company's own Google app
description: Make one Google app for your company in Google Cloud and add it to Trina AX once, so Google Drive, Gmail, Calendar, Docs and Sheets can be connected. Internal for Google Workspace, External in Testing for personal Gmail.
---

To connect Google Drive, Gmail, Google Calendar, Google Docs or Google Sheets, your team uses **its own Google app**.
Someone who manages your company's Google account makes the app once in Google Cloud, and an owner or admin adds it to
Trina AX once. From then on all five Google apps sign in with it, and people see your company's app name on Google's
screen.

This is the same way other AI workspaces connect Google (Onyx, Omni, Open WebUI and LibreChat each ask for your own
Google app). Your Google data goes from Google to your team's server only, through an app your company controls.

It takes about 15 minutes: most of it in Google Cloud, then one dialog in Trina AX. It works the same on a team the
Trina hosting service runs and on a server you run yourself (on a server you run yourself, see also
[Your company's Google app on a server you run yourself](../operate/google-own-app-self-installed.md)).

:::tip
**What you need**

| Value | Where it comes from | Where it goes |
|---|---|---|
| Two **return addresses** | The Trina AX dialog, step **In Google Cloud**, each with **Copy** | Google Cloud › Clients › your client › **Authorized redirect URIs** |
| The list of **permissions** (scopes) | The block on this page, [Add the permissions](#in-google-cloud) | Google Cloud › **Data access** › **Manually add scopes** |
| The client's **JSON file** (or **Client ID** and **Client secret**) | Google Cloud › **Clients** › **Download JSON**, right after you make the client | The Trina AX dialog, step **Add it here** |
:::

:::note
The screenshots on this page use a made-up team, "Acme". Google Cloud's own screens are not shown, because they change
often: this page quotes Google's labels and links to each Google Cloud page instead.
:::

## Internal or External: which app to make

Google calls who may use an app its **Audience**. Pick one:

| | **Internal** | **External**, left in **Testing** |
|---|---|---|
| For | A company on **Google Workspace**: everyone signs in with an address of your company, such as `name@acme.com` | People with **personal Gmail** accounts, or a mix of accounts outside one Workspace |
| Who can sign in | Every account of your company, and only those | Only the people you add as **test users**, at most **100** |
| Google review | None | None while it stays in Testing |
| What people see at Google | Your app's name, no warning | A **"Google hasn't verified this app"** warning: they choose **Advanced**, then **Go to** your app's name |
| How long a sign-in lasts | Until someone disconnects it | **7 days**: then Google asks the person to connect again |

For most companies, **Internal** is the right choice. **External in Testing** suits a small team on personal Gmail;
keep its 7-day sign-in in mind.

:::tip
Do not choose **Publish app** for an External app. A published app that asks for these permissions needs Google's
verification, and for Gmail and Drive also a yearly security assessment. Left in Testing, it needs neither.
:::

You need to be the team's owner or an admin in Trina AX, and able to make a project in Google Cloud (for Internal: in
your company's Google Cloud).

## In Google Cloud

Sign in to [Google Cloud](https://console.cloud.google.com/) with your company's account (for External, any Google
account you will keep).

:::steps
#### Make a project
Open [New project](https://console.cloud.google.com/projectcreate). Give it a name you will recognize, such as
"acme-trina", keep your company under **Organization** (if you have one), and choose **Create**. Make sure the new
project is chosen at the top of the page before the next steps.

#### Switch on five APIs
Open each page below and choose **Enable**:

- [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)
- [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com)
- [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
- [Google Docs API](https://console.cloud.google.com/apis/library/docs.googleapis.com)
- [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com)

Switch on all five, even if your team uses only some of the Google apps today.

#### Name the app and choose its audience
Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). The first time, it shows **Get started**:

1. **App Information**: an **App name** people will recognize, such as "Acme Trina", and a **User support email**.
2. **Audience**: choose **Internal** (Google Workspace) or **External** (personal Gmail). See
   [Internal or External](#internal-or-external-which-app-to-make).
3. **Contact Information**: an email address Google may write to about the project.
4. **Finish**: agree to Google's policy and choose **Create**.

**External only: add your test users.** Open [Audience](https://console.cloud.google.com/auth/audience). Leave
**Publishing status** on **Testing**. Under **Test users**, choose **Add users** and enter the Google address of each
person who will connect Google, at most 100. Someone who is not on the list is refused by Google. Add new people here
before they connect.

Later you can change these in [Branding](https://console.cloud.google.com/auth/branding) and
[Audience](https://console.cloud.google.com/auth/audience).

#### Add the permissions
Open [Data access](https://console.cloud.google.com/auth/scopes) and choose **Add or remove scopes**. Under **Manually
add scopes**, paste the whole block below, choose **Add to table**, then **Update**, then **Save**.

```
openid
https://www.googleapis.com/auth/userinfo.email
https://www.googleapis.com/auth/userinfo.profile
https://www.googleapis.com/auth/drive.readonly
https://www.googleapis.com/auth/drive.file
https://www.googleapis.com/auth/gmail.modify
https://www.googleapis.com/auth/gmail.settings.basic
https://www.googleapis.com/auth/calendar
https://www.googleapis.com/auth/documents
https://www.googleapis.com/auth/spreadsheets
```

These are exactly the permissions Trina AX asks for, for all five apps together. Leave none out: a sign-in without one
of them is refused.

#### Make the sign-in client
Open [Clients](https://console.cloud.google.com/auth/clients) and choose **Create client**.

1. **Application type**: **Web application**.
2. **Name**: anything, such as "Trina AX".
3. Under **Authorized redirect URIs**, choose **Add URI** twice and paste both return addresses. Copy them from Trina AX
   (the dialog in the next part shows them, each with **Copy**). They look like this, with your team's address:

   ```
   https://<your team address>/api/integrations/google-drive/callback
   https://<your team address>/api/integrations/google-apps/callback
   ```

4. Choose **Create**. In **OAuth client created**, choose **Download JSON** and keep the file. Google shows the secret
   only now; if you lose it, make a new secret for the client.
:::

## In Trina AX

:::steps
#### Open a Google page
In **Admin › Connected apps**, choose any of the Google apps, **Gmail** for example. Until a Google app is added, the
page says it is not set up yet. All five pages end with **Team settings**, and its first row is **Google sign-in**:
"Google isn't connected yet. Add your company's own Google app once: Google Drive, Gmail, Calendar, Docs and Sheets
then sign in with it."

![Gmail's page in Admin › Connected apps: Team settings with the Google sign-in row first and the Use your company's app button](../images/google-own-app/row-trina.webp "Team settings › Google sign-in")

#### Press Use your company's app
The dialog **Use your company's Google app** opens. Its first step, **Before you start**, explains Internal and
External and links to this page.

![The Use your company's Google app dialog, Before you start: about 15 minutes in Google Cloud, and a link to the guide](../images/google-own-app/dialog-start.webp "The dialog, step 1: Before you start")

#### In Google Cloud
The second step lists the Google Cloud steps above, with a link to each page, and the two return addresses of your
team, each with **Copy**. Copy them from here into **Authorized redirect URIs**, so they are exactly right.

![The dialog, In Google Cloud: numbered steps with a link to each Google Cloud page, and the two return addresses of Acme's team, each with a Copy button](../images/google-own-app/dialog-cloud.webp "The dialog, step 2: In Google Cloud")

#### Add it here
Drop the file you downloaded from Google, or choose it. If you would rather type, **Enter the ID and secret instead**
opens two fields for the **Client ID** and **Client secret**. A file that does not list both return addresses is
refused, with a line saying which one to add in Google Cloud.

![The dialog, Add it here: the button to upload the file downloaded from Google, a line saying it can also be dropped there, and Enter the ID and secret instead](../images/google-own-app/dialog-upload.webp "The dialog, step 3: Add it here")

#### Check and save
The last step, **Before you save**, says what changes, with your team's numbers: how many people will need to
connect Google again, and that shared Google accounts and Drives shared with the team need an admin to reconnect them. Nothing
changes until you choose **Save**. **Cancel** leaves everything as it was.

![The dialog, Before you save: how many people in Acme will need to connect Google again, a line about shared Google accounts and Drives shared with the team, and the Save and Cancel buttons](../images/google-own-app/dialog-confirm.webp "The dialog, step 4: Before you save")
:::

After **Save**, the row says "People sign in with your company's Google app, for Google Drive, Gmail, Calendar, Docs
and Sheets." with who set it and when. Its ⋯ menu has **Replace** (to add a new file, for example after a new secret)
and **Remove it (turns Google off for everyone)**. You set it once: the row is the same on all five Google pages.

![The Google sign-in row after Save: People sign in with your company's Google app, set by an admin of Acme on a date, with the ⋯ menu open](../images/google-own-app/row-company.webp "Google sign-in, with your company's app")

On a phone the ⋯ stays beside the row's name, as in a phone's settings.

![The Google sign-in row on a phone, 390 pixels wide: the line about your company's Google app, with the ⋯ button beside the row's name](../images/google-own-app/row-company-phone.webp "Google sign-in on a phone")

## What members do

Once the app is added, every member can connect their own Google account:

1. Open **Settings › Connectors** and choose Google Drive, Gmail, Google Calendar, Google Docs or Google Sheets.
2. Press **Connect**. Google shows your company's app name and the permissions; they choose **Continue** (with an
   External app: first **Advanced**, then **Go to** your app's name).
3. Back in Trina AX, the app shows **Connected**. The AI can now use it in their chats.

Until an admin adds the app, a member's Google pages say an admin has to set it up, with **Ask admin to add it**. An
owner or admin sees **Set it up** instead, with a link to this guide.

With an **External** app in Testing, Google ends each sign-in after 7 days: the Google app then shows **Reconnect**, and
the person connects again the same way.

## Reconnect after a change

Google ties every sign-in to the app that made it. So when you add the company's app for the first time, replace it
with another client, or remove it, the earlier sign-ins stop working:

- **Each person** sees **Reconnect** on their Google apps in **Settings › Connectors**, once. Google then shows your
  company's app name.
- **Shared Google accounts and Drives shared with the team** show **Reconnect** under **Team settings** on their Google
  page. An admin reconnects them; until then the AI can't use them.

This also applies to Google connections made before Trina AX asked for your own app (they went through Trina's shared
Google app, which no longer connects Google Drive, Gmail, Calendar, Docs or Sheets). They show **Reconnect** once your
company's app is added. Disconnecting one of them removes it from the server; to remove Trina's old app from your
Google account too, use **Remove Trina’s access at Google** on the page, which opens
[Third-party apps & services](https://myaccount.google.com/connections).

![A member's Gmail page in Settings › Connectors after the switch, asking to connect Google again with a Reconnect button](../images/google-own-app/member-reconnect.webp "A member's Gmail page, asking to connect again")

## Optional: trust the app in the Admin console

If your company limits which apps may use Google accounts, a Google Workspace super admin marks the app as trusted.
Without this, people may see `admin_policy_enforced` when they connect.

1. Find the app's client ID. It is in the JSON file you downloaded, after `"client_id":`, and on the client's page in
   [Clients](https://console.cloud.google.com/auth/clients). It ends with `.apps.googleusercontent.com`.
2. Sign in to the [Admin console](https://admin.google.com/) as a super admin.
3. In the menu on the left, open **Security**, then **Access and data control**, then **API controls**.
4. Choose **Manage Third-Party App Access**, then **Configure new app**.
5. Paste the client ID into the search box and choose your app in the list.
6. Choose who it applies to (usually the whole organization), set **Trusted**, and finish with **Configure** (Google's
   last button; its name can differ a little).

## What Trina AX keeps

- The app's ID and secret are kept in **a private file on your team's server**, readable only by the server. They are
  never shown again: not on the page, not in a log, not in the activity log.
- On a hosted team, **the Trina hosting service runs that server**, so it runs where that file is. The secret alone
  opens nothing: each person still signs in at Google and agrees there.
- People's own Google sign-ins are kept sealed on the server, as before.
- **Sign in with Google** (signing in to Trina AX itself with a Google account) is separate: it needs no app of your
  own. See [Sign in with Google](sign-in-with-google.md).

## Replace or remove it

On any Google page, in **Team settings › Google sign-in**, open ⋯:

- **Replace**: add a new file, for example after you made a new secret or another client. People connect Google again
  once if it is another client.
- **Remove it (turns Google off for everyone)**: it asks first. After you confirm, Google Drive, Gmail, Calendar, Docs
  and Sheets stop working for everyone until a company app is added again, and the app's file is removed from the
  server. You can then delete the client in Google Cloud.

If your team's address changes, the Google sign-in row says so. Add the two new return addresses to the client in
Google Cloud, download its file again, then open ⋯ › **Replace** in Trina AX: the dialog opens at **In Google Cloud**
with the new addresses to copy. Until then, nobody can connect Google.

## Problems

| What you see | What to do |
|---|---|
| **`redirect_uri_mismatch`** on Google's page | A return address in Google Cloud is missing or differs by a letter. Open [Clients](https://console.cloud.google.com/auth/clients), choose your client, and paste both addresses again from the dialog's **In Google Cloud** step. Saving can take a few minutes to work. |
| **"Some permissions were not ticked. Connect again and keep every box ticked."** | The person unticked a box on Google's screen, or a permission is missing in **Data access**. Check that the whole block above is listed there, then connect again with every box ticked. |
| **`admin_policy_enforced`** | Your company's Admin console blocks the app. Mark it trusted (see [above](#optional-trust-the-app-in-the-admin-console)). |
| **An account from outside the company** is refused (Google says the app can only be used within its organization) | That is what **Internal** means. Use an account of your company. Shared Google accounts must be company accounts too. With personal Gmail accounts, make an External app instead. |
| **`access_denied`**, or Google says the app is being tested and the person has no access (External) | The person is not a test user. Add their Google address under [Audience](https://console.cloud.google.com/auth/audience) › **Test users**, then connect again. |
| **"Google hasn't verified this app"** (External) | Expected while the app is in Testing. Choose **Advanced**, then **Go to** your app's name. |
| A Google app shows **Reconnect** every week (External) | Google ends an External app's sign-ins after 7 days while it is in Testing. Connect again; with Google Workspace, an Internal app avoids it. |

Full details for developers and operators: [Google apps](../../GOOGLE-APPS.md) and [Google Drive](../../GOOGLE-DRIVE.md).
