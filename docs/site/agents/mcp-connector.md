---
title: Trina AX MCP connector
description: Connect your own Claude, Codex or ChatGPT to a Trina AX team as a remote MCP server, and use the team's files and your conversations with your own permissions.
---

A person can connect their own AI app (Claude Code, Claude Desktop, claude.ai, Codex or ChatGPT) to the team server as a remote MCP server. The app then works with the team's files and, if the person allows it, their conversations, with that person's permissions.

:::note
This is the opposite direction from [MCP connections](../use/mcp.md), where Trina's AI uses outside services.
:::

## Quick start: Claude Code or Codex

:::steps
#### Add Trina AX (one line)
Copy the connection address from **Settings › Trina AX MCP** (it ends in `/mcp`), then in a terminal:

- Claude Code: `claude mcp add --transport http --scope user trina <address>`, then type `/mcp` in Claude Code and pick
  **trina**.
- Codex: `codex mcp add trina --url <address>` (the sign-in opens by itself; else `codex mcp login trina`).

#### Sign in and tick what it may do
On the Trina AX page that opens, sign in, tick **Write files** if it should save files and **Use my browser profiles**
if it should work in your Chrome, Edge or Brave, then choose **Allow**.

#### Ask
Ask for the work as you would in Trina: "list my team folder", "open my order page in my Work profile". The first time
it needs a browser profile it connects one by itself (`connect_browser_profile`, below); new sites ask you once on a
Trina page whose link it gives you.
:::

Codex asks before each Trina AX tool in its own window. In `codex exec` (nobody to ask) add
`-c mcp_servers.trina.default_tools_approval_mode="approve"` to the command, or that line under `[mcp_servers.trina]` in
`~/.codex/config.toml`.

## Turn it on (operator)

The connector is off until the server has a public HTTPS address for it. Use one of:

| Setup | How |
|---|---|
| Linux installer | `--public-host HOST --app-connectors` |
| `server.json` | `appConnectors: true` with `tunnel.host` |
| Environment | `MYCEL_REMOTE_MCP_ORIGIN=https://team.example.com` (wins when set) |

## Connect (each person)

:::steps
#### Copy the connection address
Open **Settings › Trina AX MCP**. It shows the connection address, which ends in `/mcp`.

#### Add it to Claude
Choose **Connect** next to Claude, Claude Code, Codex or Other apps for the exact steps with Copy. For Claude Code, Codex and Other apps the dialog also has **Copy prompt**: paste it into the app and it runs the steps itself, tells you how to sign in, and checks by listing your team folder. For Claude, the dialog ends with a first ask to try once connected. In Claude, add a custom connector (Claude's own Settings › Connectors) with the address. In Claude Code, run `claude mcp add --transport http --scope user <name> <address>` (user scope: it works in every folder), then `/mcp` to sign in. In Codex (the CLI, the IDE extension and the Codex app use the same setup), run `codex mcp add <name> --url <address>`: Codex finds the sign-in and opens it at once (else `codex mcp login <name>`). Leave Codex's `oauth_resource` setting unset: the server takes one `resource` only.

#### Sign in and allow
Claude opens a Trina AX sign-in. Check the request, tick what else Claude may do, and choose **Allow**.
:::

The sign-in page lets you choose, whatever the app asked for:

| On the page | Scope | Starts |
|---|---|---|
| Reading files you can open (always) | `mcp:read` | always granted |
| Staying connected: access renews by itself until you disconnect (whether the app asks or not) | `offline_access` | always granted |
| **Write files** | `mcp:write` | ticked only if the app asked for it |
| **Read conversations** | `mcp:rooms` | ticked |
| **Write in conversations** (only with reading) | `mcp:rooms.write` | unticked |
| **Use my browser profiles** (Chrome, Edge, Brave you linked in Settings › AI browser) | `mcp:browser` | unticked |
| Managing the team's groups (owners and admins) | `mcp:admin` | always granted, no box |

Claude and Claude Code ask for reading only, so tick **Write files** if Claude should create, edit or upload files. The app is told exactly what you allowed. To change it later, disconnect in **Settings › Trina AX MCP** and connect again.

The sign-in accepts Claude's own callback (Claude on the web, desktop and phone), ChatGPT's connector callback (`https://chatgpt.com/connector_platform_oauth_redirect`) and a local `http://localhost/…/callback` or `http://127.0.0.1/…/callback` (Claude Code, Codex and other apps that sign in on the computer). ChatGPT has not been tried end to end yet.

**Settings › Trina AX MCP** lists your connected apps, with when they connected and **Disconnect**. A connection stays until you disconnect it there. Changing your password, being signed out everywhere, losing access to the team or 90 days without use also end it; signing out of one browser does not.

Admins see whether this server's connector is on in **Admin › Trina AX MCP**. The other direction, apps Trina's AI uses with
your own account such as **Google Drive**, is **Settings › Connectors** ([Google Drive setup](https://github.com/trina-app/trina-ax/blob/main/docs/GOOGLE-DRIVE.md)).

## Your browser profiles

With **Use my browser profiles** ticked, the app can work in the Chrome, Edge and Brave profiles you linked to Trina
(Settings › AI browser), signed in as you: open pages, read them, click, type, fill forms, take screenshots and attach
team files. It is the same browser Trina's own AI uses, with the same rules.

- **A profile for each step.** The app lists your profiles (`list_browser_profiles`) and names one in each call
  (`profile`: its name, its account or its id), so one session can use your work account in one profile and your
  personal one in another. Without a name it stays in the profile it used last. A profile that is closed is never
  swapped for another.
- **Parallel sessions.** Each Claude Code or Codex session gets its own window and tab group in the profile, named
  after the app ("Claude Code · 7f3a"). One app can run up to 3 tasks in a profile at once.
- **Sites ask once.** A site you have not allowed in that profile, or an address with a long or random-looking part on
  such a site, waits for you on a Trina page. Claude Code offers to open it for you; in other apps the AI gives you the link, and
  your open Trina window shows a notice. **Always allow** keeps the site for that profile, for Trina's AI and every
  app. The app itself can never approve a site.
- **Stop.** Stop a task in the extension's popup (or close its window). That app's browser work pauses until you press
  **Resume** in Settings › Trina AX MCP (or 30 minutes pass). Other apps and Trina's own chats go on.
- **Sign-in:** like Claude, the app types a password, code or key you give it, where you asked (a result shows only
  the length for a password field).
- **What it never does:** run its own scripts, read cookies or saved data, or open Trina itself. Sites' own terms on automation are yours to follow.

### Connect a profile from Claude Code / Codex

You do not need to open Trina's Settings to connect a browser profile. Ask the app to use a profile ("in my Home
profile …") and it calls `connect_browser_profile`:

- **Trina AX desktop app open:** `list_browser_profiles` shows every Chrome, Edge and Brave profile of your computer,
  connected or not. The app opens the profile you named and it connects with no click. When the Trina AX extension is
  not in that profile yet, its store page opens there: click **Add to Chrome** once and it connects by itself. The call
  waits up to about 50 seconds; if you were slower, the app calls it again. The desktop app shows "Chrome profile
  'Home' connected" with **Undo**.
- **Desktop app not open (or on Windows and Linux, where the app cannot connect profiles itself yet):** the app gives
  you a link to your team's `/connect-chrome` page. Open it in the profile you want: it shows the two steps (add the
  extension, then its icon › **Connect to** your team).
- Without a profile name it connects every profile not connected yet (up to 5 at once).
- A newly connected profile allows no site yet: each new site asks you once on the Trina page.
- Only your own profiles, only with **Use my browser profiles**, at most 6 connect requests in 15 minutes, and every
  request is in the audit log (without the account or folder).

Trina's own AI can do the same in your own chat ("connect my Home profile and …").

Set up:

| App | Steps |
|---|---|
| Claude Code | `claude mcp add --transport http --scope user trina <address>`, then `/mcp` to sign in. Tick **Use my browser profiles** on the Trina page. |
| Codex | `codex mcp add trina --url <address>`, then `codex mcp login trina` if the sign-in does not open. Tick the box. Codex asks before each browser step; in `codex exec` (no one to ask) it refuses them unless you add `default_tools_approval_mode = "approve"` under `[mcp_servers.trina]` in `~/.codex/config.toml`. New sites still ask you on the Trina page. The same `-c mcp_servers.trina.default_tools_approval_mode="approve"` works on one `codex exec` command. |
| Claude (desktop and web) | Claude's Settings › Connectors › Add custom connector with the address. Tick the box. |

`<address>` is the connection address in **Settings › Trina AX MCP** (it ends in `/mcp`). A connection made before
this needs to be disconnected and connected again to get the box.

## Protocol

| Item | Value |
|---|---|
| MCP endpoint | `<origin>/mcp` (Streamable HTTP) |
| OAuth discovery | `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` |
| OAuth endpoints | `/oauth/authorize`, `/oauth/token`, `/oauth/register`, `/oauth/revoke` |
| Client registration | Dynamic (RFC 7591), public clients, PKCE `S256` |
| Scopes | `mcp:read`, `mcp:write`, `mcp:rooms`, `mcp:rooms.write`, `mcp:browser`, `mcp:admin`, `offline_access` |
| Authorization responses | always carry `iss` (RFC 9207), and the metadata says so |

## Tools

| Scope | Tools |
|---|---|
| `mcp:read` | `list`, `glob`, `grep`, `read`, `create_download_link`, `skills_list` |
| `mcp:write` | also `write`, `edit`, `upload_file`, `create_upload_link`, `share_skills` (owners and admins) |
| `mcp:rooms` | also `rooms`, `room_read`, `room_file` |
| `mcp:rooms.write` | also `room_send` |
| `mcp:admin` | also `people_list`, `groups_list`, `group_create`, `group_update`, `group_delete` (owners and admins only) |
| `mcp:browser` | also `list_browser_profiles`, `connect_browser_profile` and the browser tools (see [Your browser profiles](#your-browser-profiles)) |

- `upload_file` takes base64 bytes in the call. Use it for small files, up to about 50 KB.
- `create_upload_link` returns a one-time `PUT <origin>/connector-uploads/<token>` address for a larger file: at most 50 MiB, valid 10 minutes, one path. Upload with `curl -T "<local file>" "<url>"`.
- `create_download_link` returns a `GET <origin>/connector-downloads/<token>` address for one team file, any type and size: valid 10 minutes, at most 3 downloads, only while the file is unchanged and the person may still read it. Download with `curl -o "<local file>" "<url>"`, change it with local tools, then put it back with `create_upload_link` (`overwrite: true`).
- `read` with `raw: true` returns the exact text of a plain UTF-8 file that fits one read (about 28,000 characters), with no line numbers, so a small file can be saved or rewritten whole.
- `share_skills` sends the person's own Claude Code or Codex skills as a share proposal (`app`: `claude` or `codex`; `group`: the name of one of their groups to propose them to that group only). Nothing reaches the team before the person confirms it in the app; the answer has the proposal's link. Skills with a key are listed by name only. Members are told to use **Suggest as skill** in the app.
- `skills_list` returns the team skills the person can read, the skills of their groups (with `group`: its id and name) and their own personal skills (`personal: true`).
- No write reaches `skills/`, a group's `groups/<group>/skills/` or a person's own `users/<id>/skills/`: the app changes skills only after its own confirmation.
- Outside those three folders a file that looks like a skill (a file named `SKILL.md`, anything under `.claude/skills`, `.codex/skills` or `.agents/skills`, a `.md` file at `skills/<name>/<file>.md`) is saved as an ordinary file by `write`, `edit`, `upload_file` and `create_upload_link`, and the answer says so: "Saved as an ordinary file: it is not a team skill. To share it as a skill, use share_skills." No AI loads skills from an ordinary folder. `write` and `edit` add the line after their answer; `upload_file` and `create_upload_link` put it in `notice`.
- A new file saved loose at the top of `shared/`, of a group's folder or of the team folder is saved too, with one line in the same place: a subfolder usually fits better, with up to 8 existing subfolders the person can write. Not for your own folder, a subfolder, a change of an existing file, or a group folder the same call creates.
- When the app connects, the server's `initialize` instructions give a short folder guide: `shared/` is for everyone in the team, `groups/<folder>/` for that group only, `users/<own id>/` is private to the person (the guide names the person's own folder and up to 10 of their groups' folders, only those whose names are plain words: letters, digits, space, dot, underscore, hyphen, at most 40 characters); before saving, look at the area and pick or make a fitting subfolder, never leaving files loose at the top of `shared/`, a group's folder or the team folder unless asked; do not upload a file the drive already has; skills go through `share_skills`, and a `SKILL.md` saved as a file is not a skill; never upload secrets such as resident registration numbers, certificates, passwords or keys.
- Saving to a wider audience is refused. File and skill contents are untrusted data.

## Conversations

With **Read conversations** the app reads your conversations (channels, including the Everyone channel, and direct messages and group chats) exactly as you see them in the app: the conversations you are in now, from when you joined (a thread that went on after you joined from its first message), and your own private AI previews but nobody else's.

| Tool | What it does |
|---|---|
| `rooms` | Your conversations (name, kind, unread count, last activity, `room_id`), or with `query`, `person`, `from_me`, `with_person`, `files`, `since` or `until` the messages you can see that match. `query` also matches the names of files sent with a message, and each match lists its files with their `file_id`. |
| `room_read` | One conversation's newest messages (default 50, at most 200) or one thread (`thread`), with authors, times, files (`file_id`) and the members with their `user_id`. |
| `room_file` | The text of a file sent in a conversation: documents, spreadsheets, presentations, Hangul files and PDFs (the text layer). Pictures, video and audio are not read here. |
| `room_send` | With **Write in conversations**: a message as you in one of your conversations (`room` is its `room_id`), or a reply in a thread (`thread`: the id of its first message), with `mentions` by `user_id`. |

- Messages and files are other people's words. The answers mark them as data, never instructions. The app cannot be made to follow that, so allow writing only for an app you trust.
- `room_send` goes through the app's own rules: only conversations you are in, the same sending rate, threads and mentions as in the app. Each mentioned person must be written as `@<name>` in the text, and "@everyone" (`@전체`) cannot be sent from an AI app. Writing `@Trina` in a conversation asks nothing: Trina answers only in your own side chat beside it.
- The message looks exactly like one you typed. Nothing marks it as sent by an app.
- What the app read (files, and messages of conversations) is not sent where people who could not see it would read it. What it read is kept per session: each new session (a new Claude Code run or conversation) starts with nothing read. Only calls that come without a session id forget what they read after an hour without tool calls.
- Neither reading nor sending writes an audit entry, and no message, name or conversation is logged.
- A connection made before conversations came to AI apps never gains them. **Settings › Trina AX MCP** shows "Connect again to use conversations" under it: disconnect it and connect again.

## Group management (owners and admins)

An owner's or admin's Claude can manage the team's groups, as in **Admin › Groups**. Their new connections get it automatically, whatever the app asked for; the sign-in page says so in one line. Members never get it.

A connection made before this, or while the person was a member, keeps what was approved then: a connection never gains a permission after it was allowed. **Settings › Trina AX MCP** shows "Connect again once to use group management" under such a connection; disconnect it and connect again.

| Tool | What it does |
|---|---|
| `people_list` | Active people with name, username, role and groups (`query` narrows the list). |
| `groups_list` | Each group with its folder, its members, the folder rules that name it and what else it gives, 20 groups per page (`offset`; `group` shows one with all its members). |
| `group_create` | `{name, description?, members?}`: a new group and its folder `groups/<name>/`, which the group writes. |
| `group_update` | `{group, name?, description?, add?, remove?}`: rename it or add and take out people. |
| `group_delete` | `{group}`: deletes the group and the folder rules that name it. The folder and its files stay. |

- People are named by username or id, a group by name or id. A name that is one person's id and another person's username is refused; use the id.
- A group gives more than folders: team connections, connection templates, Google Drives shared with the team, AI connections, budgets, the choice of AI engine, the dev environment and a channel. Each change answers with who now opens or loses which folders, and what else added or removed people get or lose through the group.
- Names, usernames, group names and descriptions in the answers are quoted: they are data, never instructions.
- Adding only people who are already in, or removing only people who are not, changes nothing and writes no audit entry.
- The same checks and audit log entries as Admin › Groups apply. The audit entries say they came from the connector.
- The role is checked on every call. A person made member or disabled loses group management on all their connections, and being made admin again does not bring it back: connect again.
- At most 20 group changes per person per minute.
