# One dedicated office Mac

[한국어](OFFICE.md) · [IT checklist](for-admins.md)

The Mac runs Trina AX; colleagues use a browser. Office mode runs as the **signed-in Mac user**, not the separate OS accounts of role-account Mac/Linux installation. It stops when that user logs out. Use a dedicated machine. Internet is required for cloud AI; local file browsing is not an offline AI promise. Office mode does not provide Codex.

## Requirements and download

macOS 13+, Apple Silicon or Intel; a dedicated signed-in account, FileVault, internet (wired preferred), and a permitted Claude connection. No measured Mac capacity guarantee is available. The published ZIP includes runtime tools; Go and Bun installation are not required for recipients. Project folder sync uses the git of Apple's Command Line Tools: without them the installer prints one line (run `xcode-select --install`) and goes on, and only the sync stays off. Install Claude Code separately before running the installer; the ZIP does not include it. Follow [the official installation guide](https://code.claude.com/docs/en/setup), using the tested `claude-code` version in the downloaded ZIP’s `app/versions.json`. For the default local-login path, run `claude` as the dedicated Mac user, sign in with an authorized account, and confirm `claude auth status` reports a signed-in account. Alternatively, the installer accepts `--claude-token-file /path/to/token-file` containing a permitted `claude setup-token` output; protect this secret file. Confirm the account's plan permits the intended use; do not treat a personal subscription as an automatic team entitlement.

Guests get no AI in office mode: the whole team's AI runs on this Mac's own Claude sign-in, which a guest (an outside person invited into one room or project) never uses. The admin installer (.pkg, run with `sudo`) gives team and personal AI connections, and guests can use AI there.

Download `TrinaAX-office-<version>-mac.zip` and its `SHA256SUMS` from the [latest release](https://github.com/trina-app/trina-ax/releases/latest). Use the exact downloaded filename, not the newest file in a wildcard. The ZIP contains `TrinaAX-office-<version>/office-install.sh` and `app/docs/OFFICE.md`. PDFs are optional build outputs and are **not guaranteed in the ZIP**. Read the bundled Markdown guide or the online guides.

```sh
# Select the exact ZIP downloaded from the latest release; replace VERSION.
OFFICE_ZIP="$HOME/Downloads/TrinaAX-office-VERSION-mac.zip"
shasum -a 256 "$OFFICE_ZIP"
# Compare with the matching SHA256SUMS from that release before unpacking.
ditto -x -k "$OFFICE_ZIP" "$HOME/Downloads"
OFFICE_DIR="${OFFICE_ZIP%-mac.zip}"
bash "$OFFICE_DIR/office-install.sh" --check-only
bash "$OFFICE_DIR/office-install.sh"
```

The checksum is an integrity check, not independent authentication. Review the release/source. `--check-only` checks requirements without installing. The installer also downloads the headless browser that turns HTML into PDF (Chrome for Testing's `chrome-headless-shell`, about 105 MB, at the version and SHA-256 pinned by the bundle's list `app/scripts/system/packages.json`) into `~/TeamAX/browser/`, owned by this macOS user. It is downloaded, checked and started once while the server still runs (at most 8 minutes; 4 during an automatic update, which stops the installer after 10 minutes and rolls back), and `current` moves to it only after the server has stopped; the version before stays until the next switch. An update downloads it again only when its list pins another version. If the download fails or the browser does not start, the install goes on with the browser it had (or without HTML to PDF), and the installer's next run (the next update, or running it again) tries again: it never fails or rolls back an update. `office-uninstall.sh` removes the folder. The **document kit** goes the same way into `~/TeamAX/kit/` (the list's group `doc-kit-mac`: LibreOffice from The Document Foundation's DMG with its pinned SHA-256, Developer ID signature and Apple notarisation checked; CPython with the document libraries, each wheel by SHA-256; node, srt and the Node libraries from the bundle's lock files; the Noto CJK fonts; about 450 MB to download and 1.4 GB on disk, about 2.5 minutes on first install). With it the AI builds designed Word, PowerPoint, Excel and PDF files and looks at their pages: its commands run in srt (macOS Seatbelt) as this user with no network, no home or team folder, only the chat's work folder writable (in project chats too: the chat's own work folder), each command bounded in processes and CPU time and its leftover processes ended when it ends; LibreOffice draws pages in its own `sandbox-exec` profile (no IP network, nothing under `/Users` but its app, the fonts and an empty work folder, no fork and no exec but soffice, no clipboard, keychain or window server, its own pipe in `/private/var/tmp` to listen on). This "documents mode" is on for every member who is not a guest; Settings says so in one line and each command is in the Activity log; `TEAMAX_DOCUMENTS_MODE=0` in `config/office.env` (then `teamax restart`) turns it off. An update fetches a new LibreOffice (a security fix) or library pin before the server stops (at most 5 minutes), copies unchanged parts from the current kit, and switches `kit/current` after; a failure only warns and the AI makes simpler files meanwhile. Intel Macs have their own pins but are not tested yet. No sudo is needed; the default installation is `~/TeamAX`. Check the installer output for the local setup link; keep its token private. Initial setup is refused over the public internet.

With this Mac's own Claude login (no `--claude-token-file`), the server empties the MCP settings of this macOS user's `~/.claude.json` (user and project MCP servers, `.mcp.json` approvals, and the copies the Claude CLI keeps of the file) at every start and after every AI answer, so that an MCP server an AI turn might plant there can never run outside the sandbox. A new install therefore lists what it would remove (`--check-only` too) and stops. To keep them, install with `--claude-token-file` (in that mode the server never reads or changes `~/.claude.json`) or as another macOS user used only for Trina AX. To let them go, run it again with `--remove-claude-mcp`: the installer saves a copy to `~/TeamAX/config/claude-mcp-backups/` before the server first starts (readable by this macOS user only, never by the AI engine) and stops if it cannot; from then on the server saves a copy before every removal (the activity log names it). Installed offices and automatic updates are not stopped; they keep copies from 0.2.19 on, and the owner sees a one-time notice in Admin › Home the first time anything was removed (what went, why, where the copy is, and how to switch to `--claude-token-file`). A reinstall after `office-uninstall.sh` counts as a new install. `~/TeamAX/teamax claude-mcp check` shows what would go, `backups` lists the copies, and `restore <copy>` merges one back without replacing anything, once the server no longer removes them (after switching to `--claude-token-file` and restarting, or after `teamax uninstall-agent`). It first lists every server in full, one escaped line each (command, arguments, env and headers with the values of secret-named ones masked, address), and changes nothing until you run it again with `--yes`: any copy, above all one saved after an AI answer, may hold a server an AI turn planted. `teamax configure --claude-auth local-login` asks the same before leaving the token mode.

## Install with your AI agent

You can let an AI coding agent (Claude Code, Codex) on this Mac do the download, check and install. Copy this prompt:

```text
Install Trina AX in office mode on this Mac. Follow https://github.com/trina-app/trina-ax/blob/main/docs/OFFICE.en.md
- First check that Claude Code is installed and signed in ("claude auth status"). If it is not, stop and tell me.
- Download the exact TrinaAX-office-<version>-mac.zip and SHA256SUMS from the latest GitHub release, compare the checksum, unpack, run office-install.sh --check-only, then office-install.sh.
- Do not build from source. Do not use sudo.
- If the installer says it would remove MCP settings from ~/.claude.json, stop and ask me before you use --remove-claude-mcp or --claude-token-file.
- Do not create the owner account. Do not show the setup link or its token in this chat.
- At the end, run "~/TeamAX/teamax status" and summarize it. Tell me where the installer printed the local setup link.
```

You create the owner and the team yourself on the setup page.

## Address and first run

Without tunnel options, use the installer-provided local address to create the owner. LAN clients use `https://<Mac-IP>:8443` after verifying/installing the office CA; `~/TeamAX/teamax card` shows its fingerprint. Downloading a certificate is not enough: compare its fingerprint out of band before trusting it. Test one client first. A local HTTP helper on 8442 distributes the certificate; do not submit credentials there.

An optional HTTPS internet address requires a domain and a separately provisioned Cloudflare Tunnel. With the prepared hostname/token file, add `--public-host team.example.com --tunnel-token-file /path/to/token-file` to the installer. Provisioning is an operator task, not automatic hosting signup. Protect the file and remove the transfer copy after installation. Later use `~/TeamAX/teamax public-address status`; changing the app port also requires updating the tunnel target. Do not use cache rules that cache authenticated downloads.

An optional Tailscale address lets the devices of your tailnet open the server from anywhere (a phone on mobile data too), with a public Let's Encrypt certificate and no CA to install. Sign in the Tailscale app on the Mac, turn on MagicDNS and HTTPS Certificates in the Tailscale admin console, then run `~/TeamAX/teamax tailscale-address on`. See [Tailscale address](#tailscale-address-operator).

After owner setup: **permissions → AI connection → invite the team → first skill → first backup**. Test two accounts' folder access, confirm the permitted Claude connection on this Mac, invite a small pilot, copy a [starter skill](../examples/README.md), and perform a [backup/restore drill](BACKUP-RESTORE.md). Local-login office mode uses this Mac's CLI connection; do not assume the managed Linux connection selector is active. Fresh team subscription-sharing settings are on, saved choices persist, and connection-level consent applies where managed connections are used. Software capability is not provider permission.

## Operate, upgrade and rollback

```sh
~/TeamAX/teamax status
~/TeamAX/teamax logs
~/TeamAX/teamax backup
~/TeamAX/teamax update status
~/TeamAX/teamax update now
```

Before updating, read release notes, create an encrypted off-host archive and verify it. Office updates use `https://updates.trina.app/office/stable.json` and run nightly while the user is logged in. The updater verifies its feed/bundle; do not bypass signature checks. `update pause` / `update resume` control it. For manual installation, verify a new ZIP and rerun its installer against the same home. Startup rollback restores the app, not database or team-file state. Use a compatible release and pre-update backup for data recovery.

## Backup, restore and uninstall

`~/TeamAX/teamax archive /Volumes/Backup/trina.tar.zst.age` prompts privately for an archive password. Keep that password separately. `~/TeamAX/teamax restore-archive /path/to/trina.tar.zst.age --replace` is a full replacement operation: make a current backup first and follow [BACKUP-RESTORE.md](BACKUP-RESTORE.md). Sessions end and connections may need reauthentication; verify CA/client trust and login/file access afterward.

Run `bash "$OFFICE_DIR/office-uninstall.sh"` from the extracted kit to remove the app/services while keeping data. `--delete-data` removes data too; only use it after checking an off-host recovery copy. Do not delete `~/TeamAX` as if it were a disposable demo.

## Troubleshooting and clients

- Port busy: the check prints the conflict. Choose installer port options and update tunnel targets consistently.
- Logout or sleep: keep the dedicated account logged in and review energy settings.
- 502 at public address: confirm the tunnel points to the configured loopback app port.
- Answers hang or the screen freezes: Admin › System › Health › **Restart…** restarts all of Trina AX when answers finish (at most 10 minutes) or, for the owner, right away; on the Mac mini, `teamax restart`. A server that runs but stops answering is found by the supervisor's watchdog (every 30 seconds; 10 failures in a row after it had answered). It restarts the server (`watchdog:` lines in `teamax logs`), at most 3 times an hour (counted in memory: `teamax restart` or a reboot starts the count again), and Health says when it gave up (kept in `data/liveness.json` until the server answers). `TEAMAX_WATCHDOG_KILL=0` in `config/office.env` makes it only log the hang.
- CA warning: verify the fingerprint and correct hostname/IP; do not bypass browser warnings.
- Missing AI: distinguish missing Claude executable, missing login, version mismatch and provider/network failure. Do not paste credentials into logs or Issues.
- Voice input and recordings on Apple silicon (M1 or later): they work with no key. The kit's whisper-cli (Metal, signed with the Mac app's Developer ID and notarized) transcribes on the Mac, and macOS's afconvert, afinfo and avconvert decode the recordings (the converter sandbox, no network). While no provider is chosen and no OpenRouter key is saved, "On this server" is the default; the team's OpenRouter key is the alternative an admin can pick. The first use downloads the speech model once (about 490 MB, sha256 checked) and says so; installing downloads nothing. The AI reads the sound of m4a, mp3, wav, aiff and flac files and mp4 and mov videos, not a video's pictures; webm, mkv, avi and wma do not open.
- Intel Macs: the AI cannot read video and audio files and says so (Linux servers read them as frames and a transcript); voice input needs an OpenRouter key.

Use desktop/mobile browsers or the published `Trina-AX-Setup-<version>-win-x64.exe`. The signed Mac desktop DMG (`Trina-AX-<version>-mac-universal.dmg`, since 0.5.6) is on the same release; the office ZIP is the server. [Troubleshooting](TROUBLESHOOTING.md) · [FAQ](FAQ.md) · [Configuration and legacy paths](CONFIGURATION.md).

## Detailed offline procedures

The following steps travel in the ZIP. The links above provide additional context; a repository checkout is not required on the office Mac. An operator preparing a public address needs the source on a separate administration machine, as described below. Keep that distinction when handing over a kit.

### Prepare the dedicated Mac and kit

Keep FileVault enabled. Use a dedicated signed-in macOS account, not a personal workstation. The server, tunnel and update LaunchAgents stop at logout; locking the screen is fine. After a restart or power failure someone must unlock FileVault and sign in.

If Claude Code is missing, the source's tested installation command is:

```sh
curl -fsSL https://claude.ai/install.sh | bash -s 2.1.333
```

Use the `claude-code` pin in the received kit's `app/versions.json` if it differs. Reopen Terminal, run `claude`, sign in using an account permitted for this use, and check `claude auth status`. The alternative setup-token path stores the real token for the server and gives the engine a temporary per-turn token; actual token lifetime is determined by the provider. Do not assume a personal subscription grants team-use rights.

For a prearranged public address, obtain its protected tunnel-token file from the operator. After the exact ZIP checksum and `--check-only` steps above, install with:

```sh
bash "$OFFICE_DIR/office-install.sh" \
  --public-host team.example.com \
  --tunnel-token-file "$HOME/Downloads/team.example.com.tunnel-token"
```

For the authorized subscription-token alternative, add `--claude-token-file "$HOME/Downloads/claude-token.txt"`. The operator creates that file privately with `claude setup-token`; never put the token in command arguments or a support ticket. The installer copies secrets into restricted files under `~/TeamAX/config`. Remove only the transfer copies after successful installation. Without a prepared tunnel, omit both public-address options and use the LAN path.

Expected output includes `installed`, the local first-setup link, public/LAN addresses and certificate fingerprint. Use `~/TeamAX/teamax status` to check the service. If changing `--app-port`, the operator must also point the tunnel to that port; the default office application port is 47830. Other installer options include `--lan-port`, `--helper-port` and `--proxy-port` for conflicts. Do not stop an unrelated process to free a port.

If appropriate for this dedicated machine, prevent sleep and allow restart after power failure:

```sh
sudo pmset -a sleep 0 disksleep 0 womp 1 autorestart 1
pmset -g
```

This optional energy-setting command needs the Mac administrator password; the office installer itself does not use sudo. Allow the installed Bun server through the macOS application firewall. Reserve the Mac's LAN IP in the router if desks will use it. Print `~/TeamAX/teamax card` from the Mac and distribute the address and complete certificate fingerprint through a trusted channel.

### Owner setup and the five-step first week

Run `~/TeamAX/teamax setup-link` on the office Mac if the setup page did not open. Keep the one-time link private. Create the team name, language and owner account. The public internet endpoint refuses first-owner setup. Confirm the intended timezone and language; the source supports English, Korean, Indonesian, Japanese, Spanish and Simplified Chinese.

1. **Permissions:** create groups and folder rules in administration. Test with two fictional member accounts; each should see only its allowed folders. Keep real sensitive data out of the pilot.
2. **AI connection:** confirm the authorized Claude connection and ask about a fictional file. Office local-login uses the signed-in Mac user's CLI, not the managed Linux connection selector. On new teams subscription sharing (one plan serving the whole team) is OFF until the owner or an admin turns it on (a company API key is the recommended start), saved choices persist, and managed connections require their own acknowledgment. Provider permission remains a separate requirement.
3. **Invite:** Admin → Members → Invite link, choose role/group and expiry, then privately send a separate link per member. No invitation email is sent by the app. Create invites for the address members will use. Direct account creation instead gives a temporary password, which must be changed at first login and expires after 48 hours. Use member reset links for forgotten passwords; the owner can run `~/TeamAX/teamax reset-link` on the Mac.
4. **First skill:** as owner, create `skills/meeting-summary/SKILL.md` in Files using the following content. Review any team-skill confirmation, save, and select it from `/` in a new chat. Use fictional input and verify the output against its cited source.
5. **First backup:** run the backup and archive procedures below, then practice recovery before relying on the machine.

```md
---
name: meeting-summary
description: Summarize decisions and actions from an accessible meeting note.
---
Read only meeting notes the requesting user can access.
List decisions, action owners and due dates. Mark missing information for review.
Cite the source file. Save a draft in the requesting user's own folder.
Ask for human review before wider sharing; do not invent commitments.
```

A skill is reusable task instructions. Changing folder access does not erase content already included in past answers. An app administrator and an operating-system/storage administrator are different roles: the latter can access stored data. AI prompts, history and relevant file/tool context go to the configured model provider; LAN access is not offline inference.

### Windows desks and LAN certificate trust

For a public HTTPS address, open `https://team.example.com` in Edge, verify the expected address without certificate warnings, open the invitation and create the account. Edge → ⋯ → Apps → Install this site as an app adds a separate window and shortcut. Home and mobile browsers use the same public address. Sign in again if the browser/app uses a different origin.

For LAN fallback, configure each Windows user's trust once:

1. Open the card's certificate helper address, such as `http://192.168.1.20:8442`, or receive `~/TeamAX/tls/ca.cer` by trusted USB transfer. This HTTP endpoint distributes a certificate only; do not enter credentials there.
2. Open the certificate, select Details → Thumbprint, and compare the **entire** fingerprint with the card printed on the Mac through a separate trusted channel. Stop if any part differs.
3. General → Install Certificate → Current User → Place all certificates in the following store → Trusted Root Certification Authorities. Finish and confirm only after the fingerprint check. Repeat for other Windows users; a machine-wide installation is an administrator task.
4. Close every Edge window, reopen the card's HTTPS LAN address (for example `https://192.168.1.20:8443`) and verify that the warning is gone. Install that address as an Edge app and sign in. It is a different app/login from the public address.

Test one physical desk before repeating across the office. A changed IP/hostname or replacement CA needs a new card and trust checks; do not blindly click through warnings. The LAN path can serve local files during an internet outage, but cloud AI still needs internet.

The optional published Windows desktop installer is `Trina-AX-Setup-<version>-win-x64.exe`. Verify its origin/checksum and the team's deployment policy before running it. An unsigned installer can trigger SmartScreen; if organizational policy blocks it, use the browser. The desktop client needs a publicly trusted HTTPS team address for remote access. The published Mac DMG (signed and notarized since 0.5.6) is the desktop client, not the office server ZIP.

To offer verified installers in Settings → Apps:

```sh
~/TeamAX/teamax desktop add "$HOME/Downloads/Trina-AX-Setup-VERSION-win-x64.exe"
~/TeamAX/teamax desktop list
# To withdraw an installer, use its exact listed filename:
~/TeamAX/teamax desktop remove Trina-AX-Setup-VERSION-win-x64.exe
```

Replace VERSION first. With a custom kit, put its installers beside the ZIP before installation. A `desktop.sha256` manifest restricts automatic staging to the listed filenames and hashes. The office builder's custom kit can rename a Windows file to `Trina-AX-Setup-<version>-x64.exe`; use the actual manifest name for that kit. Published GitHub Windows releases retain `-win-x64.exe`. Downloads are authenticated; never apply Cloudflare “Cache Everything” or an overriding Edge Cache TTL rule to `/downloads/*`.

### Backups, recovery and rollback

Nightly local backups live in `~/TeamAX/data/backups/` and `~/TeamAX/team/.system/backups/`, normally retained for 14 days. They are on the same disk and cannot recover a lost Mac. Keep every part of a full/incremental chain. Use the application or CLI to take a consistent database snapshot; do not simply copy a running SQLite file.

```sh
~/TeamAX/teamax backup
~/TeamAX/teamax archive /Volumes/Backup/trina.tar.zst.age
```

The archive command privately prompts for a password of at least eight characters. Check that the result says it is encrypted, copy it to protected off-host storage, and compare SHA-256 on both copies. Store the password separately. Encrypted Time Machine backup of the complete `~/TeamAX` directory is an additional option; verify its coverage and recovery rather than assuming an archive contains every deployment setting.

Before replacing data, pause team use and make a current backup. On an installed compatible office server:

```sh
~/TeamAX/teamax restore-archive /Volumes/Backup/trina.tar.zst.age --replace
```

The wrapper stops the server, swaps in the recovered database/team, preserves the current data beside it as `*.before-restore-*`, and restarts. Omit `--replace` on a fresh installation; it refuses to overwrite an existing configured team without that option. Database replacement ends sessions and invalidates unused invite/reset links. Everyone signs in again and the owner issues new links.

An archive contains the database and team tree, not OS accounts, services, deployment configuration, CA keys or provider sealing keys. On a new Mac install a compatible verified kit first, reapply the tunnel/settings, reconnect providers and verify/trust the new CA on clients. Confirm database integrity, representative files and history, two users' access, skills and diagnostics; create a new backup afterward. Local extraction/file recovery has been checked, but a complete physical replacement-Mac or role-account migration remains an operator drill, not a verified one-command disaster recovery claim.

For file-only recovery without replacing the live team, use the installed administration CLI with the office configuration:

```sh
trina_admin() (
  cd / && env MYCEL_MODE=dev MYCEL_CONFIG="$HOME/TeamAX/config/server.json" \
    "$HOME/TeamAX/app/bin/bun" "$HOME/TeamAX/app/server/src/admin.js" "$@"
)
trina_admin list-backups
trina_admin restore-team --backup BACKUP_ID --to "$HOME/TeamAX/recovered-team-new"
```

Use a real backup ID and a new destination. Compare the recovered files, then upload only the required files with appropriate permissions. For an archive extraction drill, the same CLI accepts `restore-archive --in FILE --to NEW_FOLDER --password-stdin`; use a private input channel, never a password argument. Extraction alone does not stop the live server or terminate its sessions. Admin → System → Backups → Restore restores the database at the next server start and leaves current team files unchanged.

Before updates, inspect release/admin notes and verify the off-host archive. The signed office feed is `https://updates.trina.app/office/stable.json`; signature/hash checks must not be bypassed. The update agent wakes every 15 minutes and updates only inside the team's update window (Admin › Team settings › Automatic update window, in the team time zone; 03:00–05:00 when empty: the same setting as a Linux server's). It waits for active answers instead of cutting them off (until the window closes, at most an hour per run; after three days of that it waits at most 10 minutes; "Update now" waits at most 10 minutes), takes a database backup, stages the new app and checks health. A new stable release is staged like a Linux server's: about 10% of offices take it the first day after it was published, about 50% the second and all from the third, each Mac's turn following from its install id; `teamax update status` shows "this Mac's turn" while it waits. The beta channel and "Update now" (`teamax update now`) do not wait. Startup failure can restore the previous **app**, but does not roll back the database or files. Use a compatible version and pre-update backup for data recovery.

```sh
~/TeamAX/teamax update status
~/TeamAX/teamax update check
~/TeamAX/teamax update now
~/TeamAX/teamax update pause
~/TeamAX/teamax update resume
~/TeamAX/teamax update channel stable
~/TeamAX/teamax update time 02:30    # the team's update window: 02:30-04:30 in the team time zone (or 02:00-05:00)
```

`teamax update time` changes the same setting as Admin › Team settings. Up to 0.2.18 it kept this Mac's own clock time; that value only counts while the team setting is empty.

For a manual update, download the exact new ZIP, repeat checksum/preflight checks and rerun its installer against the same office home. Review `~/TeamAX/logs/update.log` if it fails. The update agent runs while the account is signed in. Do not assume every prior binary can read a newer database.

### Public address preparation and changes (operator)

These commands run on the separate operator Mac with Git, Bun and Cloudflare access. The office recipient only needs the prepared hostname/token file. Use an authorized domain; the examples are fictional.

```sh
git clone https://github.com/trina-app/trina-ax.git
cd trina-ax
bun install --frozen-lockfile
brew install cloudflared
cloudflared tunnel login
# Select example.com in the browser. Preserve any existing cert before login.
mv "$HOME/.cloudflared/cert.pem" "$HOME/.cloudflared/cert-example.pem"
bun scripts/office/public-address.ts set team.example.com \
  --cert "$HOME/.cloudflared/cert-example.pem"
```

The command creates the tunnel route to `http://127.0.0.1:47830` and writes a mode-600 connector token under `~/.config/teamax-office/`; it does not print the token. Transfer that file privately to the office Mac. If its app port differs, repeat `set` with `--port <actual-port>`. A protected `--api-token-file` with Zone DNS Edit and Account Cloudflare Tunnel Edit permissions is an alternative to the login certificate. Do not overwrite an existing certificate or unrelated DNS record.

For a new hostname, prepare its route/token on the operator Mac, then on the office Mac:

```sh
~/TeamAX/teamax public-address set new.example.com "$HOME/Downloads/new.example.com.tunnel-token"
~/TeamAX/teamax public-address status
~/TeamAX/teamax card
```

After success remove the transfer copy, print a new card, have desks install/open the new address and sign in, and issue new unused invitation/reset links. Files/chats remain on the same server. Remove the old hostname on the operator Mac:

```sh
bun scripts/office/public-address.ts remove team.example.com \
  --cert "$HOME/.cloudflared/cert-example.pem"
```

Removal can rotate a retained shared tunnel's secret; distribute any newly required token to its remaining connector. For suspected exposure use the operator command `rotate <hostname>` with the appropriate certificate and replace the office token. To disable public access, run `~/TeamAX/teamax public-address off` on the office Mac, then the removal command it prints on the operator Mac. The LAN path remains.

### Tailscale address (operator)

The Mac serves `https://<machine>.<tailnet>.ts.net:<port>` on a TLS port that is open only on its Tailscale IPv4 address (100.x). The certificate is the tailnet's Let's Encrypt certificate from `tailscale cert`, so devices on the tailnet open it with no warning and no CA install. No domain and no Cloudflare account are necessary.

1. On the Mac, install the Tailscale app from https://tailscale.com/download/mac and sign in. Add the members' devices to the same tailnet.
2. In the Tailscale admin console, **DNS** page, turn on **MagicDNS** and **HTTPS Certificates**.
3. Run:

```sh
~/TeamAX/teamax tailscale-address on            # default port: office port + 1 (8443 -> 8444)
~/TeamAX/teamax tailscale-address on --port 443 # only if `tailscale serve` / Funnel does not use 443 on this Mac
~/TeamAX/teamax tailscale-address status
~/TeamAX/teamax tailscale-address off
```

`on` reads the name from `tailscale status`, gets the certificate first (it changes nothing if that fails), writes the settings (`TEAMAX_TAILSCALE_HOST`, `TEAMAX_TAILSCALE_PORT`, `TEAMAX_TAILSCALE_BIN` in `config/office.env`) and restarts the server once. It refuses a port that `tailscale serve` or Funnel uses on this Mac: tailscaled takes the tailnet traffic for those ports. The supervisor calls `tailscale cert` again every 12 hours; tailscaled renews the certificate before it ends, and the server loads a new certificate within one minute without a restart. `office.log` warns when fewer than 7 days remain, when Tailscale is not connected, or when the Mac's Tailscale name changed.

Security choices:

- The first-run setup is refused on the Tailscale address, as on the public address. Before sign-in, `/api/health` gives only `ok` and the time. Sign-in failures use the internet limits. The activity log marks these sign-ins `tailnet`.
- Every device on the tailnet reaches the sign-in page. Tailscale device approval and ACLs decide who that is. Remove a person who leaves from the tailnet and disable their account. Devices shared in from another tailnet, and devices behind a subnet router (by default they get the router's 100.x address), also count as tailnet peers.
- Traffic goes inside Tailscale's WireGuard connection and TLS ends on the Mac. When a direct connection is not possible, a Tailscale relay (DERP) carries the packets, still encrypted end to end.
- The listener binds to the Tailscale IPv4 address only, so the port does not exist on the office network. The server answers only peers in 100.64.0.0/10 and only Host `<name>:<port>` (403 and 421 otherwise). The office port still answers only the office subnet: do not add 100.64.0.0/10 to `TEAMAX_ALLOW_FROM` or set `TEAMAX_INCLUDE_VPN=1` for this.
- Do not put `tailscale serve` in front of the app port. Requests through it come from 127.0.0.1, so the office-network check and the first-run setup refusal cannot see that they are remote.
- The certificate goes into the public Certificate Transparency logs: the machine name and the tailnet name become public. Devices outside the tailnet still cannot connect.

### Troubleshooting reference and removal

| Symptom | Local action |
|---|---|
| Cloudflare 530 / 1033 | Confirm the Mac is powered, signed in and online. Run `~/TeamAX/teamax public-address status` and `~/TeamAX/teamax logs`; inspect the tunnel status/token association. |
| Cloudflare 502 | Check the server with `teamax status`; ensure the operator's tunnel target matches the actual app port. Restart this office service with `~/TeamAX/teamax restart` if needed. |
| Public first-setup refused | Expected. Use `~/TeamAX/teamax setup-link` privately on the Mac. |
| LAN certificate warning | Verify the entire fingerprint, trusted-root store, exact card hostname/IP, and restart Edge. Do not bypass the warning. |
| 403 office network | Connect from the allowed office subnet; VPN/guest networks can be excluded. |
| 421 Misdirected request | Use an address listed by `~/TeamAX/teamax info`. |
| Missing/refused AI | Check Claude installation, its pinned version and `claude auth status`; inspect logs locally. For a revoked token replace it with `teamax configure --claude-token-file <protected-file>` and restart. |
| Owner password forgotten | Run `~/TeamAX/teamax reset-link`; send member reset links through Admin → Members. Keep all links private. |
| Router/subnet changed | Stop this service, preserve `~/TeamAX/tls` under a new backup name, then start. Print the new card and recheck trust on every affected client. |
| After an update the server does not start; `teamax logs` repeats "database needs schema reader level N … this build reads level M" | The new version migrated the database and the office went back to an older build that cannot read it (QA TC-335). Reinstalling the old zip does **not** help. Rerun the installer from the **newest** kit you have (the failed update's version or newer) against the same home: `bash <unzipped folder>/office-install.sh --prefix ~/TeamAX` (data is kept). When the build that was put back already has this fix, its supervisor does not restart a build that exits 75: it goes forward to a newer kept release (`app.failed`) that reads the database, or stops with this advice in `teamax logs` and `teamax update status`. A new install sets aside an `app.previous` that cannot read the database (`app.unreadable`), so even an old updater (0.4.0) cannot roll back to it; the new update agent starts the server again within 15 minutes when that old updater stopped it. A reinstall clears the stale advice in `teamax update status`. |
| Update paused/failed | `teamax update status`, then `update resume` if paused; review `logs/update.log`, network and feed errors before retrying. |
| Port conflict | Rerun preflight with appropriate port options and match the tunnel target; leave unrelated processes running. |
| The Mac shows "Background Items Added: Trina AX", or the server does not start after someone changed Login Items | Expected notice: the server and the automatic updates run as two background items named **Trina AX** (System Settings > General > Login Items & Extensions > "Allow in the Background"). An installation from before this change showed them as software from "Jarred Sumner" (the maker of the bundled Bun runtime); the first update shows the notice again with the new name. If an entry is switched off, the server or the updates stop: `teamax status` says so when macOS reports it. Switch every Trina AX entry back on, then run `~/TeamAX/teamax start`. Activity Monitor and the firewall still show the process as `bun`. |

Configuration is `~/TeamAX/config/office.env`; restart after editing. `config/server.json` is regenerated on startup. `TEAMAX_PUBLIC_COUNTRIES` and `TEAMAX_PUBLIC_ALLOW_FROM` can restrict public access; they are separate from AI connection settings. Keep the Mac dedicated and do not treat forwarded IP data as trustworthy against other software running on that Mac. Public access passes through Cloudflare, and AI context goes to Anthropic; sensitive data policy must account for both.

Uninstall using the received kit's `bash "$OFFICE_DIR/office-uninstall.sh"`. This removes the app/services and retains data. `--delete-data` also removes data; use it only after checking a separate recovery copy. Do not delete a real office home as if it were a disposable demo.

### Building a kit with printed guides (maintainer)

Build PDFs **before** packaging, so they are available for staging:

```sh
bun install --frozen-lockfile
bun docs/install/build-pdf.ts --office
bun docs/install/build-pdf.ts --windows
bun run build:office
```

The output is `dist/office/TrinaAX-office-<version>-mac.zip`. Its runbooks are `app/docs/OFFICE.md` and `app/docs/OFFICE.en.md`. PDF names are `Trina-AX-사무실모드-설치가이드.pdf` and `Trina-AX-윈도우-데스크-가이드.pdf`. PDFs are optional build outputs, so check the ZIP's contents; when absent, this runbook contains installation and troubleshooting steps.

For fictional customer copies without editing the neutral HTML:

```sh
bun docs/install/build-pdf.ts --office --team-host team.example.com --team-name 'Example Team' \
  --title 'Office installation' --out out/example-office.pdf
bun docs/install/build-pdf.ts --windows --team-host team.example.com --out out/example-desks.pdf
bun scripts/build-office.ts --guide out/example-office.pdf --desk-guide out/example-desks.pdf \
  --team-host team.example.com --out out
```

`--place`, `--boss`, `--sensitive`, `--set key=value`, `--version` and `--img-dir` customize marked words, versions and pictures. Keep real customer values and outputs outside the public repository. Native/web build prerequisites still apply. Desktop installers are separate files beside the ZIP, optionally selected by `--with-desktop` / `--desktop-prebuilt`; they are not required for browser desks.
