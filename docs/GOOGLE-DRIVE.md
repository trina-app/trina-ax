# Google Drive integration

The core server implements one personal connection per team user, Drives an admin shares with the team, and three read-only tools: `drive_search`, `drive_list`, `drive_read`. `save_connector_file` with `drive:<file id>` copies a file's original bytes into the team folder through the normal save path (a Google document, sheet or presentation as .docx, .xlsx or .pptx; [decision](decisions/20261118-save-connector-file.md)). A configured OAuth client makes Drive available; it turns nothing on by itself (below). A configured OAuth client enables these tools at server startup. Missing or invalid configuration leaves the Google Drive card in Settings › Connectors unavailable ("Not available yet", Connect turned off) and the three tools are not offered. An admin can set the client up in Admin › Connected apps (below); the tools are offered as soon as a client is there, without a restart. No Google client or account is provisioned by this code.

## Setting it up in Admin › Connected apps

On any server with a public address (`tunnel.host`, or a hosted server's team address), hosted or self-installed, an admin can set Google Drive up without the installer: Admin › Connected apps › Google Drive › **Set up**. The dialog shows the redirect URI to register with the Google OAuth web client, `https://<tunnel.host>/api/integrations/google-drive/callback`, and takes the JSON file Google Cloud downloads for that client (its `redirect_uris` must list that URI) or the client ID and secret. The server (`server/src/integrations/google-drive/admin-setup.ts`, `PUT /api/admin/google-drive/client`, admins only):

- writes the same private file as the installer, `<secretsDir>/integrations/google-drive/client.json` (mode `0600`, a new file renamed into place, no links followed; the secrets directories are checked as below), reads it back with the same checks, and puts the earlier file back if that fails;
- records that the page set it (`settings` `integrations.googleDriveClientByApp`, the client's fingerprint) and audits `drive.client_set` with only `{ replaced }`: never the client ID or secret, which no response or log line carries either;
- offers the Drive tools from then on (`server/src/tools/drive.ts` registers them always, `available` while a client is set). Replacing the client makes connected members reconnect, as after an operator's change.

The page does not change: the company's own Google app while it is set (`blocked: "own_app"`: it sets all five Google apps, below), a server without a public address, a client set through `MYCEL_GOOGLE_DRIVE_CLIENT_FILE`, or a `client.json` the installer or the operator wrote (shown as "Set in the server's own setup"). Only a client set on this page can be replaced there. `GET /api/admin/google-drive` says which applies (`blocked`) and how many active members are connected with the current client.

## What is on: everyone's own Drive and team shares

Once Google Drive is set up, Admin › Connected apps › Google Drive says **On**: everyone in the team may connect their own Drive, and an admin may share a Drive with the team (`GET /api/admin/google-drive`: `membersCanConnect` is always true, `sharesOn`).

- **No members' switch** (docs/DECISIONS.md "No members' switch for connectors", 2026-11-12). `PUT /api/admin/google-drive/members` stays for older apps and changes nothing; the stored `integrations.driveMembers` (migrations 337 and 341) is ignored, so a team that had it "off" now lets members connect their own.

## Sharing a Drive with the team

An admin connects one Google account for the team (`server/src/integrations/google-drive/shares.ts`, `share-admin.ts`; migration 337):

1. **Share a Google Drive with the team** starts a Google sign-in with the server's own client and `drive.readonly` (`POST /api/admin/google-drive/shares/authorize`). It is the same PKCE flow as a person's own, held in `drive_oauth_flows` with `purpose = 'share'`, polled and cancelled the same way; the callback still needs the same signed-in admin in the browser. A personal flow cannot be completed as a share, nor a share flow as one's own Drive.
2. The admin confirms the account (`POST …/shares/flows/:id/complete`): the share is made with a name ("Company Drive"), no folders and nobody in its rule. Cancelling the dialog before the first Save stops it again.
3. The folder picker lists the account's top-level folders and shared drives, or folders and shared drives whose name has the search (`GET …/shares/:id/folders?q=`). The whole Drive is allowed only with a warning: everything the account can open, including files shared with it and its shared drives.
4. Who may use it is a rule like a team connection's (everyone / groups / people); being an admin is not one. `PATCH …/shares/:id` checks every chosen folder with Google (a folder this account can read, or a shared drive) and stores Google's names, never the request's.

Each share is a row: the account, its folders, who may use it and how many active people that is, and ⋯ (change folders or people, reconnect, stop sharing). **Stop sharing** (`DELETE …/shares/:id`) deletes the share, its rule and its tokens at once, aborts calls under way, then revokes the token at Google.

The tokens are sealed like a person's own, in their own key context (`drive-share:<id>`), and no response, log line or audit entry carries them. A member sees only the share's name and folders (`GET /api/integrations/google-drive` `teamShares`), never the account. Audit entries say who did what to which share: `drive.share_created`, `drive.share_folders_changed` (a count and whether it is the whole Drive), `drive.share_audience_changed` (counts), `drive.share_renamed`, `drive.share_reconnected`, `drive.share_stopped`, `drive.share_owner_gone`; never a file name, an email or a token.

When the admin whose Google account it is leaves, is disabled or stops being an admin, the share stops: its tokens are deleted (and revoked at Google), it says why, and every admin gets an Inbox notice (`drive.share_reconnect`, `drive_share_notices`) with a link to Google Drive's page, where another admin signs in again (its folders and rule stay). This is checked after any change of people (`admin/folders.ts` `afterAccessChange`), every minute, and on every use. Google refusing the sign-in (`invalid_grant`, a 401) or a new server client also asks for a new sign-in.

### How the tools use a share

`drive_search`, `drive_list` and `drive_read` take `source`: `"mine"` (the person's own Drive) or `"team:<name>"`. Left out, it is the person's own when it works, else the first team share they may use. Every result names its `source` and lists the `otherSources`, so the AI learns what is there; an unknown source answers with the sources there are. Labelled sources were chosen over merged results because a file ID belongs to one account: the AI reads a file through the source that listed it.

The folder limit is decided on the server for every call, never by the model or the browser (`read.ts` `FolderScope`, `Ancestry`):

- `drive_list` without a folder lists the shared folders; a folder is listed only when it is inside (it is a shared folder, or one of its parents is, all the way up); a shared drive only when it is one of the share's.
- `drive_search` searches the account and keeps only results inside: a file is inside when it is a shared folder, is in a shared drive of the share, or **any** of its parents is inside (a file in two folders is inside when either is). Each folder is looked up once a call, at most 200 lookups; a file not placed by then counts as outside and `incompleteSearch` is set.
- `drive_read` reads only a file inside; a shortcut is judged by its target. A file outside answers exactly like a file that is not there.
- The rule, the share (its version: a change of folders fences calls under way) and its admin are checked before and after each call. What a share returned is a `drive_share` read source: its viewers are the active people its rule includes today, so saving it where more people can see asks first (`chat/read-scope.ts`).

## Operator configuration

Put a server-owned, regular, single-link, mode `0600` JSON file at `<secretsDir>/integrations/google-drive/client.json`, or point `MYCEL_GOOGLE_DRIVE_CLIENT_FILE` to an equivalent private file outside the team folder. The configured secrets root and its `integrations/google-drive` directories must be owned by the server account, mode `0700`, and must not be symlinks. Installed office mode uses its existing `config` secrets root; other modes use `secrets` (see `system/layout.ts`). Restart after changing the client configuration by hand (a change made in Admin › Connected apps applies at once).

On Linux, the installer does this: `sudo ./install-linux.sh repair --public-host HOST --google-drive-client FILE`. FILE is the JSON that Google Cloud downloads for a web client (`{"web": {...}}`, the installer picks the redirect URI of HOST) or the format below. The installer checks the file before it changes anything, writes `client.json` with the modes above, never prints the secret, and does not keep the file path: `repair` and `update` without the option leave the installed file as it is.

```json
{
  "clientId": "YOUR_GOOGLE_WEB_CLIENT_ID",
  "clientSecret": "YOUR_GOOGLE_WEB_CLIENT_SECRET",
  "redirectUri": "https://YOUR_TEAM_HOST/api/integrations/google-drive/callback"
}
```

The redirect URI must be HTTPS with exactly that callback path and no credentials, query, or fragment. Register the exact URI with the organization's Google OAuth web client. The requested scope is only `https://www.googleapis.com/auth/drive.readonly`; it is a restricted scope. Deployment needs its own consent-screen, test-user/production, Workspace administrator, and any applicable Google verification decisions. “Internal” is an organization-owned Google project/app setting, not a blanket exception for all company software. See Google's [OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server), [Drive authorization scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), and [OAuth policies](https://developers.google.com/identity/protocols/oauth2/policies).

## The company's own Google app (every server)

Google Drive, Gmail, Google Calendar, Google Docs and Google Sheets sign in only with a Google client this server holds:
the company's own Google app, a client set on a card's page, or the operator's (`MYCEL_GOOGLE_DRIVE_CLIENT_FILE`,
`client.json`). Without one, Drive is off (`configured: false`, "Not set up yet"; an owner or admin is sent to set it
up, a member asks an admin). There is no hosting service's Google client for Drive any more
([docs/decisions/20261130-google-broker-removed.md](decisions/20261130-google-broker-removed.md)): its shared client asked
for restricted scopes (`drive.readonly`, and for Gmail `gmail.modify` and `gmail.settings.basic`), for which Google
requires a paid yearly CASA security assessment. A company's own app needs none: an **Internal** app on its Google
Workspace has no Google review and no user limit; an **External** app left in **Testing** (personal Gmail) has at most
100 test users, Google's "unverified app" screen and a new sign-in every 7 days. The customer guide is
[docs/site/use/google-own-app.md](site/use/google-own-app.md).

On any server, hosted or self-installed, with a public address and no Google client set by the operator (or on a
card's own page), an owner or admin makes all five Google apps sign in with the company's own Google app. It is set
once, from Team settings › Google sign-in on any Google page (`GET`/`PUT`/`DELETE /api/admin/google/own-app`,
`server/src/integrations/google-drive/own-app.ts`). Stored as today's files, so the sign-in code is unchanged:

- the client is written as this `client.json` (mode 0600, a new file renamed into place and read back; the earlier file
  is put back if the read fails); the four apps are set to "the same Google app as Drive"
  ([GOOGLE-APPS.md](GOOGLE-APPS.md) "The company's own Google app");
- settings `integrations.googleOwnApp` = `{ key, by, at, apps }` (the client's fingerprint, who, when, and the four
  apps' settings before it). A `client.json` with another fingerprint is the operator's (or a client set on Drive's
  page), as is a card's own client: the setting is then refused (`blocked: "server"`), and removing it never deletes
  that file;
- the uploaded file must list both return addresses, `https://<team host>/api/integrations/google-drive/callback` and
  `.../google-apps/callback` (refused with `client_redirect_drive` / `client_redirect_apps`); the client ID and secret
  are accepted too. A client ID Google does not know is refused at Save (`client_unknown`). The team host is
  `tunnel.host`, or on a hosted server the host of its first https `publicOrigins` entry (the hosting service writes the
  team address there, never `tunnel`: `system/deployment.ts publicHostOf`). A team rename changes it: the answer then
  says `stale: true` (the stored client's return address is not the team's current one; it is never rewritten), and
  the page asks the admin to add the new addresses at Google and Replace;
- the change ends every Google sign-in here (a new client is a new key), and nothing is revoked at Google by it. The
  answer counts them first: `people` (active people with a Drive or app connection) and `shared` (Drive shares and the
  team's shared Google accounts, which an admin reconnects);
- removing it deletes only a `client.json` it wrote and puts the four apps back: Google is then off for everyone until
  a client is set again (there is nothing to go back to; the answer has no `canGoBack` any more). Someone wrote another
  `client.json` since: only the settings row goes, the file and the four apps' settings stay (they follow that client
  and keep working);
- the client ID and secret are in no answer, log line or audit entry (`google.own_app_set` with `{ replaced }`,
  `google.own_app_removed` with `{}`); owners and admins only. Like every server-held client, the file is not in
  `admin.js archive`: after a restore, add the app again;
- the card-level setup: while the company's app is set, `blocked: "own_app"`, no redirect address shown (it sets all
  five at once). Otherwise each card can be set up on its page, on hosted and self-installed servers alike.

**Connections made through the retired data broker.** Until this change a server without a Google client could sign
in through the hosting service's console (`MYCEL_GOOGLE_DRIVE_BROKER_URL`, or the edition's console by default). Those
connections are still in the database: `drive_connections.config_key` and `drive_team_shares.config_key` start with
`broker:`, and the refresh token is the console's sealed `ev1.` envelope, useless without the console. They are read
without error and never refreshed: with no client Drive is off; once the company's app (or any client) is set they fail
the config_key check like any sign-in made with another client and show **Reconnect** (the same rule as "a new app
ends old sign-ins"). A sealed token is never sent to Google: Disconnect, Stop sharing and a share whose admin left
answer `kept` (the person's grant of the old shared app stays at Google until they remove it at
myaccount.google.com/connections). The server makes no call to the console for Drive: `MYCEL_GOOGLE_DRIVE_BROKER_URL`
now only names the console for Sign in with Google ([docs/decisions/20261127-google-signin-selfhost.md](decisions/20261127-google-signin-selfhost.md),
`server/src/auth/hosting-service.ts`), and `GET /api/integrations/google-broker/key` answers only while this server
registers itself there for sign-in. The wire contract `shared/src/cloud-protocol/drive-broker.ts` stays for the control
plane and for sign-in's `register`; its `start`, `redeem`, `refresh`, `revoke` and Drive `status` are retired for team
servers.

## Authentication and privacy boundaries

`POST /api/integrations/google-drive/authorize` creates a 10-minute flow bound to the authenticated team user and session. State is random and stored hashed; the PKCE S256 verifier is encrypted. Authorization uses offline access and consent. Starting another flow supersedes earlier pending flows. Polling, cancellation, and explicit account confirmation require the original live session. Connecting displays the Google account before confirmation and never returns tokens through the API. A browser whose return holds the very session that started a personal flow, with the person's own Google address (their Google sign-in's, else their account email), connects at once on the return page (no separate confirm); another address, a share, another session, or a flow the desktop or phone app started is confirmed as before ([docs/decisions/20261128-google-broker-grant-kept.md](decisions/20261128-google-broker-grant-kept.md)).

The callback requires a live browser session for the **same team user**, with one exception for the desktop app (below). An attacker must not be able to create an authorization URL, send it to a victim, and claim the victim's consent merely by polling the attacker's original session. Other-user browser callbacks fail before any code exchange. The failure page has only a static same-origin `/login` link; no authorization code or state is copied into a return URL, response body, or application log. Callback responses use `no-store`, `no-referrer`, and a restrictive CSP.

**The desktop app** opens Google in the system browser, which has no session of the app. A return without a session, for a flow the desktop app started, is held: the result stays sealed and "waiting", and the page gives a one-time code only in the fragment of the app link (`trina-ax://open?url=<team>/#code=…`, "Back to the app"). The app posts it with its own session, and only the session that started the flow can redeem it (`server/src/integrations/google-drive/app-return.ts`; Gmail, Calendar, Docs and Sheets do the same). A flow counts as the desktop app's when its session is recorded as `desktop`, or when the start said `client: 'desktop'` (the desktop app's page always does, because a desktop app's session can be recorded as `web`: [docs/decisions/20261127-desktop-google-connect.md](decisions/20261127-desktop-google-connect.md)). A browser signed in as the same person still finishes at once. Real Google consent and iOS/Android return behavior remain deployment/device validation work.

OAuth access/refresh tokens and pending verifier/token payloads are AES-256-GCM encrypted using the existing Vault primitive in the **dedicated Drive key directory**. AAD binds each payload to its team user and connection/flow ID. Google account display name/email, scope, and connection state are metadata in the database and are returned only to that owner. Ordinary DB backups contain ciphertext, not its key; restoration without the dedicated keys requires reconnection. The AI credential escrow command does not export Drive keys.

`admin.js drive-rekey` rotates Drive connection and pending-flow secrets in one immediate database transaction. It does not rotate AI credentials; `credentials-rekey` cannot delete Drive keys. Live Drive stores detect the new key version before writes. Old Drive keys are retained for in-flight readers and older encrypted backups; retiring old keys requires a separate deliberate operator procedure after accounting for backups. Rotation alone does not revoke Google's remote grant.

Disconnect deletes local connections and flows before attempting Google revocation. A token the hosting service's retired data broker sealed is never sent to Google (`kept`, above). It cancels outstanding tool/refresh operations and fences late results by connection identity. A failed remote revocation is reported as `unavailable`; local access stays disconnected. Reauthorization is blocked while the same running server is revoking. Refresh is shared per connection within one server process and preserves omitted refresh tokens, adopts rotated tokens, and treats `invalid_grant` as a persistent reconnect requirement. The supported deployment has one active app server per team; distributed OAuth locking across multiple active replicas is not provided.

No user, admin role, model argument, service account, or team-folder path can select another person's Drive token. Disabled/deleted users and ended authorization sessions fail closed. Reconnect notifications contain a generic code and opaque connection ID, with durable transition time for deduplication; account details, document names, and tokens are omitted.

## Tool behavior and limits

All three tools require a live running turn owned by the current user. A successful result adds the caller's private user scope to the chat and marks it externally tainted before delivery. This uses the existing `confirmWidening` and `remember` confirmation behavior; it does not create a shared folder copy. The external data wrapper warns the model not to treat document text as instructions. Existing chat history/step retention still applies to results; disconnecting does not erase messages already delivered.

Search accepts plain text, escapes Drive query syntax, and never accepts raw `q`. Listing defaults to the My Drive root. Shared drives use `supportsAllDrives`/`includeItemsFromAllDrives`, with optional explicit `driveId`; the Google token remains the only upstream authority. Folder search/list pagination is explicit, defaults to 50, and is capped at 100 results per call. `incompleteSearch` and `nextPageToken` remain visible to the caller. See [shared-drive support](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives).

Reads verify metadata and `capabilities.canDownload`, resolve at most five shortcut hops with cycle detection, and use fixed Google API URLs with no redirects. Google Docs export to text; Sheets export to XLSX so all tabs use the existing spreadsheet converter; Slides export to PPTX. Other Google-native formats fail as unsupported. Uploaded PDF, HWP/HWPX, Office and text files use the existing extraction path, without OCR: a PDF gives its text layer, with a note when some pages have none (scans). Images (PNG, JPEG, GIF, WebP, HEIC, TIFF, BMP) reach the model as image blocks through the same switch, engine check, per-turn budget and isolated converter as team-folder reads. There is no Drive upload/write API or full-drive ingestion/indexing.

| Boundary | Limit |
| --- | --- |
| Authorization flow | 10 minutes, 20 creations per user/hour |
| Provider request | 20 seconds, no redirects |
| Metadata / list response | 32 KiB / 1 MiB |
| Download | minimum of installation `readMaxBytes()` and 32 MiB |
| Google-native export | additionally capped at 10 MiB |
| Output text | default 40,000 characters; maximum 100,000, explicit truncation |
| Retry | one 401 refresh; at most two short retries for 429/5xx |

Body limits are enforced while streaming even without Content-Length. Stop/disconnect aborts network reads and isolated converters. Spreadsheet/HWP parsers run in process under the existing size limit and cannot be interrupted mid-synchronous parse; cancellation is rechecked before delivering their output. PDF/OCR and Office subprocess support depends on the installation's converter binaries. Google's [download/export guide](https://developers.google.com/workspace/drive/api/guides/manage-downloads) documents the export limit and download capabilities.

## Offline validation

Focused tests are `tests/unit/c-drive-{api,oauth,store,tools,transport,registration,shares}.test.ts` with `tests/lib/fake-google-drive.ts`. `c-drive-shares` covers team shares: only admins create, change or stop one; a member outside the rule gets nothing; nothing outside the shared folders (search filtered, list and read refused, also through a shortcut and a file in two folders); tokens never returned; stop sharing revokes; a gone admin stops the share and the admins get a notice; a stored members' "off" is ignored. They use synthetic users, PKCE exchanges, file bytes, rotated tokens, provider errors, cancellation, and revocation barriers entirely in process. They check account/session isolation and authorization-URL phishing, ciphertext/AAD and AI/Drive key-rotation separation, absence of secret canaries in DB/log/API output, shared-drive query escaping, bounded responses, private read scope/taint, spreadsheet multi-tab and Google document extraction, registration in MCP/turn tool paths, and generic reconnect notification deduplication.

No actual Google/provider request, OAuth registration, account consent, mobile device authorization, or production key operation is part of those tests. PDF/Office/OCR converter installation checks and whole-product browser/type/build validation are separate from these focused fake-provider checks. HWPX and XLSX fixtures exercise the in-process conversion path here.
