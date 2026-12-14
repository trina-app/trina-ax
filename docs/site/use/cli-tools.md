---
title: CLI tools
description: An owner or admin adds GitHub CLI, Cloudflare Wrangler or the Supabase CLI once for the team, with a limited token, and the people they pick ask Trina AX to use it.
---

Some services have a command-line tool that does more than their app connection: GitHub's **GitHub CLI** (`gh`),
Cloudflare's **Wrangler** and the **Supabase CLI**. The team's owner or an admin adds one once, with a token made at
that service, and picks who may use it. Those people then ask Trina AX in a chat, for example "which pull requests are
open in our website repository?", and Trina AX runs the tool on the team server. Nobody installs anything.

:::tip
**What you need**

- **To add a tool**: the team's owner or an admin, and an account at the service that can make a token.
- **To use a tool**: be one of the people the admin picked. Nothing to set up.
- **The server**: a Linux team server with the dev environment on. New hosted teams have both; otherwise an admin turns it on in Admin › Team settings.
:::

For now these tools only **read**: lists, details and checks. They do not deploy, merge, write or delete.

## Add a tool (the owner or an admin)

:::steps
#### Open CLI tools in Admin › Connected apps
In **Admin**, choose **Connected apps**. The **CLI tools** section lists the team's tools. Choose **Add a CLI tool**.

#### Pick the tool
Choose GitHub CLI, Cloudflare Wrangler or Supabase CLI.

#### Make a token that can only read
The page shows the steps for that service, with a link to its token page. Give the token only what it needs:

- **GitHub**: a fine-grained token for your organisation, only the repositories Trina AX should read, and **Read-only**
  for Contents, Pull requests, Issues and Actions. Expiration 90 days.
- **Cloudflare**: a custom token with **Workers Scripts Read**, **Workers KV Storage Read**, **D1 Read** and **Account
  Settings Read**, for one account. Copy that account's **Account ID** too (Workers & Pages › Account Details).
- **Supabase**: a token limited to the projects Trina AX should read, with **Read only** permissions. A Supabase token
  with full access reaches every project of the account, so limit it, or use an account that holds only those projects.

#### Paste it, pick who may use it, and add
Paste the token and choose **Everyone** or some groups and people. **Add and install** installs the tool on the team
server; the row says **Installing…**, then **Ready**.
:::

:::warning
Trina AX runs the tool **as the token you add**. Everyone you allow acts as this token, within what the token allows.
That is why the token should only read, and only what the team needs.
:::

The token is sealed in your browser before it is sent, kept encrypted on the team server, and never shown again. The
tool itself only ever sees a stand-in; the real token is added to its requests on the way out, and only to the
service's own addresses.

## The tool's page

Choose a tool in the CLI tools section to open its page:

- **Runs as**: whose token it is. **Replace token** tries the new token on the team server first and saves it only if
  it works.
- **Who may use it**: change it with **Change**.
- **Version**: **Update** appears when this release of Trina AX brings a newer version of the tool.
- **Last used**: who used it last and when. **Test** runs a simple check (for example `gh auth status`) and shows what
  the tool printed. Every use is in **Admin › Activity log**.
- **Remove**: deletes the token from the server and everyone's **Always allow** for it. The token still works at the
  service until you delete it there.

## Use a tool (everyone the admin picked)

**Settings › Connectors** lists the **Team CLI tools** you may use, and whose token each runs as. Ask Trina AX in a chat
to use one. The first time Trina AX runs a command, a card asks you, and says whose token it uses; **Always allow**
covers that one command from then on. Take it back in **Settings › Allowed for Trina**.

In a chat other people wrote in, Trina AX asks before every run. While a guest is in a chat, the team's tools are off
there.

## Tools that sign in through a browser

A tool that signs in only through a browser on your own computer (for example the Higgsfield CLI) cannot run on the team
server; its connection under **Connected apps** is the way to use that service instead.
