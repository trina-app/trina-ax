---
title: Apps in conversations
description: Let Sentry, GitHub, Google Forms, Stripe, Jira, HubSpot or any other service post updates into a conversation, as cards everyone in the conversation sees.
---

A conversation can get updates from the services your team already uses: new **Google Forms** responses, errors from
**Sentry**, pull requests and failed checks from **GitHub**, or anything else that can send a message to a Webhook URL.
They arrive as cards from the app, with its logo and an **APP** tag, never as a person. Repeats of the same thing (the
same error, the same pull request, an edited response) go into one thread under the first card, and the first card's
status line changes as things move on.

## Add an app

1. Open the conversation and press **⋯** at the top right (next to the bell), then choose **Add an app**. If you don't
   see it, you can't add apps here: in a channel only its owners and admins can (see below). Once the conversation has
   an app, the item reads **Integrations · 1** (the number of apps) and opens the list, with **Add an App**.
2. Pick a service. They are tiles, grouped by the chips on top (with a search field): **Forms** (Google Forms, Typeform, Tally, Jotform), **Payments & orders**
   (Stripe, Shopify), **Work** (Notion, Zendesk, Jira, HubSpot) and **For developers** (GitHub, Sentry). The last chip,
   **More services**, shows a few more (Toss Payments, Channel Talk, PortOne). **Other app**, the last tile, takes anything else. A service that needs a plan or a role says so at the top of its guide (for example *Needs: a paid Notion plan*).
   An Other app gets a name first (for example *Backup alerts*): its messages show under that name.
3. Press **Copy** next to the Webhook URL (Google Forms: **Copy code**) and follow the numbered steps in that service.
   Nothing is added to the conversation until you copy, so you can look first and close the guide.
4. The guide shows what happens live: *Waiting for the first message*, *Connected*, or why the last try wasn't shown.
   After two minutes with nothing, **Nothing yet?** lists the usual mistakes for that service and how to send a test.
   **Show an example** shows, inside the guide, how its messages will look. Nothing is posted.

You can also start from **Settings › Connectors**. Sentry, Notion, Stripe and Atlassian (for Jira) have
**Add to a conversation** on their page (and under their row once connected). It lists only the conversations where you may add apps; pick one and
it opens with that service's guide. If you have none yet, start one with **New message** first.

![Add an app: its messages appear in the conversation for everyone in it, then Google Forms, Other app, GitHub and Sentry](../images/room-apps/picker.webp "Add an app")

Who can do this: in a channel (including the Everyone channel), its owners and admins; in a 1:1 or a group chat, anyone in it.
Everyone else in the conversation sees the cards, replies in their threads and asks Trina about them. A tap on the app's name
says who set it up.

Everyone in the conversation sees an app's messages, people who join later too. Pick the conversation with care: an error report or a
form answer can hold customer data.

### In the conversation

Each update is a card under the app's name, with an **APP** tag, what happened, a status line and a link to open it in
the service. Replies go in the card's thread, as with any message. The conversation's **✦** side chat offers **What happened
today?** (Google Forms conversations also **Summarize today's responses**), which sums up the apps' messages with what needs someone first; in a thread it offers **Summarize this
thread**.

![A conversation with cards from Sentry, GitHub and a sign-up form, each with an APP tag, and the ✦ side chat open with What happened today?, Catch up, Anything for me? and Summarize](../images/room-apps/side-chat.webp "App cards and the side chat")

### Google Forms

Google Forms has nothing to paste a URL into, so Trina gives you a short script for the form
([Apps Script triggers](https://developers.google.com/apps-script/guides/triggers/installable)).

- In the form open **⋮ › Apps Script**, delete what's there, paste the code and save.
- Pick **setUp** at the top and press **Run**. Google shows **Google hasn't verified this app**: that's expected, because
  the script is your own and runs only in your account. Choose **Advanced › Go to … (unsafe)**, then allow access.
- If the form collects email addresses, each response shows the respondent's email. Turn **Respondent's email** off in
  the app's settings to leave it out. Anyone who can edit the form can see the code.

### Forms, payments and work tools

Typeform, Tally, Jotform, Stripe, Shopify, Notion, Zendesk, Jira and HubSpot each have their own guide with the steps
in that service, named the way it names them. In short:

- **Typeform**: the form's **Connect › Webhooks › Add a webhook**, paste and save, then turn it on (its switch starts
  off and works only after saving).
- **Tally**: the form's **Integrations › Webhooks › Connect**, paste into **Endpoint URL**.
- **Jotform**: the form's **Settings › Integrations**, search **WebHooks**, paste the Webhook URL, then press
  **Complete Integration** and **Finish** (both buttons work only once the URL is in; don't press **Add New Web Hook**).
- **Stripe** (Admin or Developer role): **Developers › Workbench › Webhooks › Create an event destination**, tick the
  events the guide lists, choose **Webhook endpoint** and paste into **Endpoint URL**.
- **Shopify** (store owner or staff with Settings access): **Settings › Notifications › Webhooks › Create webhook** for
  **Order creation**; optionally again for Order payment, Order cancellation and Refund create.
- **Notion** (paid plan): the database's **Automations**, action **Send webhook**; tick at least the title and Status.
- **Zendesk** (Team plan or higher, admin): create a webhook, then a trigger that sends the body the guide gives you
  (**Copy body**, in that step).
- **Jira** (space admin): the space's **Space settings › Automation › Create flow**, trigger **Work item created**,
  action **Send web request** with the body the guide gives you (**Copy body**). Optional second and third flows for
  **Work item transitioned** and **Work item commented** put status changes and comments into the work item's thread
  ([Jira automation actions](https://support.atlassian.com/cloud-automation/docs/jira-automation-actions/)).
- **HubSpot** (Data Hub Professional or Enterprise): a deal-based workflow with the action **Data ops › Send a
  webhook**, **Customize request body** with the keys the guide lists; optionally one for contacts and one for tickets
  ([HubSpot workflows](https://knowledge.hubspot.com/workflows/how-do-i-use-webhooks-with-hubspot-workflows)). A
  contact shows its name and company, never its email or phone.

Form answers show in the conversation as they were given, email addresses too; uploaded files show only their name (Google
Forms: only how many, so the script needs no access to your Drive). Payment
and order cards show a customer's name (and city for Shopify), never their email, phone or card.

Stripe, Shopify, Zendesk, Typeform and Tally can sign what they send. **Optional: make it safer** in the guide takes the
service's signing secret (or gives you one to paste there); after that only signed messages are shown. A secret Trina
gives you (Typeform, Tally, GitHub) starts with the first message signed with it (Tally fills in a secret of its own
under **Add a signing secret**: replace it with Trina's): until then, messages without it still
show, so nothing is lost before you paste it in the service. Jira and HubSpot
can't sign: their Webhook URL is the only key, so keep it private.

### More services

The picker's **More services** chip shows services used mostly in Korea. The same list shows for everyone.

- **Toss Payments**: the developer center's **웹훅 › 웹훅 등록하기** (Webhooks › Register webhook), paste the Webhook URL and tick
  **PAYMENT_STATUS_CHANGED** ([Toss Payments webhooks](https://docs.tosspayments.com/guides/v2/webhook)). Cards show
  the amount, the order's name and the payment method; never a card number, account or phone. Optional: the
  developer center's security key (**API 키 › 보안 키**, API keys › Security key).
- **Channel Talk**: **Settings › Webhook › Create new webhook**, paste the Webhook URL and turn on chat and message
  notifications ([Channel Talk webhooks](https://developers.channel.io/en/articles/Webhook-events-7bd9b8e2)). A new
  chat shows the customer's name and first message; their later messages (and, if you turn it on, your team's
  replies) go into its thread. The team's own group chats are never shown. Optional: the webhook's token.
- **PortOne** (V2): **결제 연동 › 연동 관리 › 결제알림(Webhook) 관리** (Payment integration › Integration settings ›
  Payment notifications), webhook version **결제모듈 V2** (Payment module V2), paste the Webhook URL
  ([PortOne webhooks](https://developers.portone.io/opi/ko/integration/webhook/readme-v2)). PortOne sends only the
  payment's id and state, so its cards show no amount or name. Optional: the webhook secret (**웹훅 시크릿 발급**,
  Issue webhook secret).

### Other apps

A tool that asks for a **Slack, Discord or JANDI webhook URL** can post here: paste the Trina Webhook URL in that field.
Tools that have neither can be connected through Zapier or Make; the guide's **Don't see your app?** walks through one
example for each.

Anything that can send a message to a Webhook URL (Zapier, Make, Grafana, Uptime Kuma, your own scripts) works. Paste
the Webhook URL where the service sends messages and send a test. The guide and the app's settings show **How to send**
with an example to copy:

```json
{ "text": "Backup finished: 1,204 files", "title": "Nightly backup", "url": "https://example.com/report", "thread": "nightly-backup" }
```

- `text` is the message, and the only field you need (`content` works too).
- `title` adds a heading, `url` one link, and messages with the same `thread` go into one thread.
- `priority` (`high`, `medium` or `low`) shows a priority badge on the card, and `labels` (up to 3 short words, such
  as `["Google #3", "ChatGPT"]`) shows them as tags. Both are optional.
- Slack-style messages (`blocks`, `attachments`), plain text and a plain form post (`text=…`, the same fields; or Slack's
  `payload` field) are taken as well. An `Idempotency-Key` header makes a
  retry post only once.

```bash
curl -X POST -H 'Content-Type: application/json' -d '{"text":"Hello from my app"}' <Webhook URL>
```

An Other app shows the first letter of its name on its own colour, so two Other apps in one conversation don't look the
same. To give it a picture instead, open its settings and choose **Change icon**: **Upload an image** (PNG, JPEG or
WebP; it is cut to a square) or **Pick an emoji**. **Remove icon** brings the letter back. The icon shows on all of the
app's messages, older ones too. A message can't change the app's name or icon: fields such as Slack's `username`,
`icon_url` and `icon_emoji` or Discord's `avatar_url` are ignored, so nothing posted to the Webhook URL can pass for a
person or another app.

### GitHub

Per repository; you need admin access to it ([GitHub docs](https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks)).

- In the repository open **Settings › Webhooks › Add webhook**.
- Paste the Webhook URL into **Payload URL** and choose **application/json**.
- Choose **Send me everything** and press **Add webhook**. Trina shows only what you turn on in the app's settings.
- *Optional, safer:* **Copy secret** in the guide and paste it into **Secret**. From the first delivery signed with it
  (GitHub's ping when you save), Trina shows only what GitHub signed ([validating deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)).

If nothing arrives, **Recent Deliveries** on the webhook's page in GitHub shows what was sent.

### Sentry

Sentry calls this an internal integration ([Sentry docs](https://docs.sentry.io/organization/integrations/integration-platform/)).
You need to be an owner or a manager in Sentry.

![Connect Sentry: the Webhook URL box with Copy, three numbered steps in Sentry, two optional sections and Waiting for the first message](../images/room-apps/guide-sentry.webp "The Sentry guide")

- In Sentry open **Settings › Developer Settings › Custom Integrations** and choose **Create New Integration › Internal
  Integration**.
- Paste the Webhook URL into **Webhook URL**.
- Under **Permissions** set **Issue & Event** to **Read**; under **Webhooks** tick **issue**. Save.
- *Optional, safer:* paste the integration's **Client Secret** into the guide. From then on Trina shows only what Sentry
  signed ([how Sentry signs](https://docs.sentry.io/organization/integrations/integration-platform/webhooks/)).
- *Optional:* to also post when an alert rule fires, add the action **Send a notification via an integration** to the
  rule and pick this integration, then turn on **Alert fired** in the app's settings.

## Settings

**⋯ › Integrations** lists the conversation's apps under **Apps**, with **Add an App**. One app's page has:

- Who set it up, and **How to connect** (its steps again).
- **A status line**: the last message, *Paused*, *Waiting for the first message*, or, after **Regenerate** and until
  the first message arrives on the new URL, *Waiting for GitHub to use the new Webhook URL* (the row in the list says it
  too).
- **Warnings**, each with one action: why the last try wasn't shown (**Check the secret**), *Someone who left knows this
  Webhook URL* (**Regenerate**), and, for a service that can sign but has no secret yet, *Not signed: anyone with the Webhook URL can
  post* (**Make it safer**).
- **Change icon** (Other apps): an image or an emoji in place of the first letter of its name, or **Remove icon**.
- **Name**: the name its messages show under.
- **Show in this conversation**: the kinds of updates to post (for apps that send more than one kind). An optional event you
  never set up in the service (for example Shopify's refunds) says *Not set up in Shopify*, with a link to that step.
- **Post quietly**: a short line, with no unread mark or alert.
- **How to send** (Other apps).
- **Webhook URL**: **Copy** it again, or **Regenerate** it (the old one stops working at once; paste the new one into the
  service).
- **Remove app**: the app can't post any more; its messages stay.

![Sentry's settings: set up by Olga with How to connect, the last message, a Not signed warning with Make it safer, Name, Show in this conversation switches, Post quietly, Webhook URL with Copy and Regenerate, and Remove app](../images/room-apps/settings.webp "An app's settings")

## Limits

An app posts at most 500 messages a day (Google Forms: 500 responses). Past that it pauses until midnight (your team's
time zone): the conversation gets one line, and the people who manage it get a notice in **Activity** (and on their phone and in their browser) with **Resume now**
(once a day). All of a team's apps together post at most 5,000 messages a day: past that every app pauses until
midnight, and the line and notice say *Your team's apps reached 5,000 messages today*, with no **Resume now**. Form
responses it skipped are still in the form's Responses tab. Cards are plain text: nothing in them can mention anyone,
run anything or hide a link.

## When apps can't reach the server

Apps need an outside connection to send messages to your team. Hosted teams and servers that use the Trina relay have
one. A server on an office network only does not: the conversation's **Add an app** says so, and the owner can **Turn on
connection** in **Admin › System › Connection**. A server with its own public address and a country or network list
still takes app messages from anywhere; Admin › System › Connection says so.
