# Self-host on Linux

[한국어](INSTALL-LINUX.md) · [IT checklist](for-admins.md) · [On a Windows PC (WSL2)](INSTALL-WINDOWS.md)

Use a dedicated server or VM. **systemd must be PID 1 and cgroup v2 must be available. A plain Docker container is not supported by this production installer.** Do not bypass those checks. For Docker, use the image and compose file in [INSTALL-DOCKER.md](INSTALL-DOCKER.md) instead (fewer limits than this install). A local demo is a separate development environment.

## Steps at a glance

Do these in order. Each one names the machine it runs on.

1. **Server:** check the [Requirements](#requirements).
2. **Server:** run the [Download, verify, check](#download-verify-check) block in a new, empty folder. It ends inside the
   extracted kit folder (`TrinaAX-server-<version>-linux-<arch>`).
3. **Server, in that kit folder:** run [Install](#install).
4. **Your computer:** open the SSH tunnel and the setup page ([First run](#first-run)). Then create the owner and the team.

Skip [Build a kit from source](#build-a-kit-from-source-developers): it is for developers only.

## Install with your AI agent

You can let an AI coding agent (Claude Code, Codex) do steps 1 to 3. Run the agent on the server, or on your computer
when it can reach the server over SSH. Copy this prompt:

```text
Install Trina AX on this Linux server. Follow https://github.com/trina-app/trina-ax/blob/main/docs/INSTALL-LINUX.en.md
- Use the latest signed release kit: run "Download, verify, check" in a new, empty folder, then "Install" inside the extracted kit folder.
- Do not build from source. Never use --allow-unsigned.
- Before each sudo command, tell me in one line what it does. If a check fails, stop and ask me.
- Do not create the owner account. Do not show the setup code in this chat.
- At the end, run "sudo mycel-ctl status" and summarize it. Then tell me the SSH tunnel command to run on my computer, the setup page address, and the command that shows the setup code.
```

You create the owner and the team yourself on the setup page. The agent reads the same guide as you, so check what it
did before you invite people.

## Requirements

| Item | Requirement |
|---|---|
| OS | Debian 13 recommended; Debian 12 or Ubuntu 24.04. Installer rejects Ubuntu 22.04 and RHEL-family systems |
| CPU | amd64 with SSE4.2 or arm64 |
| RAM / disk | 4 GB RAM recommended (2 GB: one concurrent run); at least 20 GB plus space for files, history and backups (the app itself takes about 1–1.5 GB: see [Kept versions](#kept-versions)) |
| Kernel | 6.12+ recommended; older kernels have isolation limitations reported by diagnostics |
| Tools / access | sudo, curl, tar, Python 3 for checksum check; internet for packages, updates and selected providers |
| Operations | A named operator, approved provider account, HTTPS access plan and off-host backup destination |

These are install requirements, not a capacity benchmark. One installation is one team.

Linux servers run no OCR. When the AI reads a photo or a scanned PDF page it sees the image itself (Admin > Team settings, "Send images, PDF pages and video frames to the AI", on by default), and scanned documents and photos are not text-searchable, as with Claude Code's own search. The installer no longer installs tesseract.

The AI reads video and audio files with the distribution's ffmpeg and ffprobe (the `ffmpeg` package, 5.1 or newer, installed by apt with the other packages; never part of the kit): frames and, when allowed in Team settings › Voice input, a transcript. Its decoders read files people upload, so keep Debian / Ubuntu security updates on (for example the `unattended-upgrades` package); they ship ffmpeg's security fixes. Without ffmpeg the AI says it cannot read video on this server.

The server learns its own public address from the release feed (`https://updates.trina.app/ip`, once over IPv4 and once over IPv6, at start and every 30 minutes) and refuses web addresses the AI opens that lead back to it (through the router or NAT in front of the server). While it does not know it (no internet, or that outbound connection blocked), every web address the AI opens needs a person and scheduled tasks open none. `MYCEL_EXIT_ADDRESS_CHECK=off` in `/etc/default/mycel` stops the check (the server then keeps asking).

HWP/HWPX text extraction is available. Visual previews are the optional HWP Preview plugin: installing it from the official list in Admin > Plugins makes the server download the pinned build over https from the release feed (the address updates come from), so that outbound connection must be open. Default release kits do not include the rhwp executable. Debian 12 does not support visual previews and Admin > Plugins says so (glibc 2.36; the pinned renderer needs 2.39). The AI's Hangul writing and filling come with the same plugin, so Debian 12 does not have them either. Original downloads and text extraction remain available. See [runtime limits](../resources/hwp/README.md).

Korean, Japanese and Chinese in PDFs: the PDFs the AI makes are drawn with the Noto Sans CJK fonts in the kit (`app/<version>/fonts/`, OFL-1.1, notice in `licenses/noto-sans-cjk/`). A Linux server has no font for these characters, so up to 0.2.15 they came out as empty boxes. Nothing to install on the server: an installed server gets the fonts with its normal update (no root step, no apt). PDFs made before that need to be made again. The fonts add about 32 MB to the kit (40 MB unpacked).

## Joining from the phone and desktop apps

People join by pasting the invite link (or the team link) into the app's first screen. Enter a server of your own as its full address; the apps ask once before they first connect to an address Trina does not run.

- **Desktop app**: needs a certificate the computer trusts. A self-signed certificate fails the first check.
- **Phone app**: needs https with a certificate from a public certificate authority (self-signed certificates and user-installed authorities are not trusted), and `GET /api/health` must answer directly, without a redirect.
- **Phone notifications** go through Trina's push service (`https://push.trina.app`) by default. To turn them off, set `MYCEL_PUSH_GATEWAY=off` (or `''`); to use a gateway of your own, set it to that `https://` address. Without the variable, an owner or admin can also choose this in Settings › Notifications › Phone.
- **The team address** is in Settings › Apps for everyone signed in, with a copy button.
- **Tapped links**: the apps open `*.trina.app` invite links directly (universal links, app links). On a domain of your own a tapped link opens the browser; the join page's **Open in the app** (`trina-ax://open?url=…`) opens the desktop or phone app. Either way the app first asks "Connect to {host}?" and loads nothing before the answer.

## Desktop app on Linux

This part is about the team's desktop app on a Linux computer, not the server. It is built for x64 and arm64. Get it
from the website's download page or from the [latest GitHub Release](https://github.com/trina-app/trina-ax/releases/latest),
and pick by system:

| File | For | Updates |
|---|---|---|
| `Trina-AX-<v>-linux-amd64.deb`, `Trina-AX-<v>-linux-arm64.deb` | Ubuntu 24.04, Debian 12 and 13 and systems built on them | the app says when a new version is out; install the new .deb over the old one |
| `Trina-AX-<v>-linux-x86_64.AppImage`, `Trina-AX-<v>-linux-arm64.AppImage` | other distributions (Fedora, Arch, …) | by itself, from your team server, after the signed release names the file; it is replaced when the app quits |

**The .deb** (open it in App Center, or from a terminal):

```sh
sudo apt install ./Trina-AX-<v>-linux-amd64.deb
```

It adds the app to the app grid, makes `trina-ax://` links (the web's **Open in the app**) open it, and installs an
AppArmor profile (`/etc/apparmor.d/trina-ax`), so Chromium's sandbox can run where Ubuntu 24.04 blocks user namespaces.
`sudo apt remove trina-ax` takes all of that away. Your data stays in `~/.config/Team AX`; delete that folder to
remove it too.

**The AppImage:**

```sh
chmod +x Trina-AX-<v>-linux-x86_64.AppImage
./Trina-AX-<v>-linux-x86_64.AppImage
```

- **FUSE:** the AppImage mounts itself with FUSE's `fusermount3` (or `fusermount`). GNOME and KDE desktops have it; on a
  minimal system install `fuse3` (`sudo dnf install fuse3` on Fedora, `sudo pacman -S fuse3` on Arch, `sudo apt install
  fuse3` on Debian and Ubuntu). It needs no FUSE 2 library. AppImages of 0.5.18 and earlier still need FUSE 2: on Fedora
  the `fuse` package (it brings `fusermount` and `fuse-libs`; `fuse-libs` alone is not enough), `fuse2` on Arch,
  `libfuse2t64` on Ubuntu 24.04. They update themselves to the new kind.
- **Sandbox:** the app runs only inside Chromium's sandbox. Where the system blocks user namespaces for programs without
  an AppArmor profile (Ubuntu 24.04 and later), the AppImage cannot use it: the app says "Install the .deb instead" and
  quits. Use the .deb there. An AppImage started with `--no-sandbox` by hand is refused the same way. Never start the
  .deb's app with `--no-sandbox` either.
- It adds no menu entry and no link handler. Use the .deb if you want `trina-ax://` links.
- For self-updates, keep the file in a folder you can write to (for example `~/Applications`).

**Keyring:** "Apps on your computer" keeps setting values (tokens, keys) in the system keyring through the Secret
Service: GNOME Keyring or KWallet. Without one in your session (for example a bare window manager, or Xfce without
`gnome-keyring`), the settings are not saved and the app says so; the connection still works without them. Your sign-in
cookies are protected by the same keyring when there is one, as in Chrome. On a desktop Chromium does not recognise
(for example sway or i3), Electron may skip a running keyring; start the app with
`--password-store=gnome-libsecret` (or `kwallet6`) there.

**Check a download** against the release's signed checksums (from a version's GitHub Release):

```sh
V=<version> # for example 0.5.18
BASE="https://github.com/trina-app/trina-ax/releases/download/v$V"
F="Trina-AX-$V-linux-amd64.deb"
curl -fLO "$BASE/$F" -fLO "$BASE/SHA256SUMS" -fLO "$BASE/SHA256SUMS.sig"
sha256sum --ignore-missing -c SHA256SUMS
# the signature of SHA256SUMS, with this repository's release keys (needs Bun)
git clone --depth 1 --branch "v$V" https://github.com/trina-app/trina-ax trina-ax-src
bun trina-ax-src/scripts/release/release-ci.ts verify-sums SHA256SUMS
```

`verify-sums` checks `SHA256SUMS.sig` with the release keys in the source of that version, then every file listed in
`SHA256SUMS` that is in the same folder. The in-app updates check the same release signature by themselves.

## Download, verify, check

Use a new download directory. Resolve the latest release once and use the same version for all files:

```sh
V=$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/trina-app/trina-ax/releases/latest)
V=${V##*/v}
ARCH=amd64 # use arm64 for an ARM server
BASE="https://github.com/trina-app/trina-ax/releases/download/v$V"
KIT="TrinaAX-server-$V-linux-$ARCH.tar.gz"
curl -fLO "$BASE/$KIT"
curl -fLO "$BASE/SHA256SUMS"
python3 - "$KIT" <<'CHECK'
import hashlib, pathlib, sys
name = sys.argv[1]
entries = {parts[1].lstrip('*'): parts[0] for line in pathlib.Path('SHA256SUMS').read_text().splitlines() if len(parts := line.split()) == 2}
assert name in entries, 'Artifact missing from SHA256SUMS'
assert hashlib.sha256(pathlib.Path(name).read_bytes()).hexdigest() == entries[name], 'Checksum mismatch'
print('Checksum OK')
CHECK
tar xzf "$KIT"
cd "TrinaAX-server-$V-linux-$ARCH"
./app/$V/root/mycel-ctl verify-bundle "./app/$V"
sudo ./install-linux.sh check --from .
```

A checksum detects download corruption; it is not independent proof of authenticity. The bundle verifier checks the embedded release signature, and the installer checks again. Do not use `--allow-unsigned` for published releases. Inspect the release/source and trust path before running downloaded programs.

## Install

Run this on the server, inside the extracted kit folder from the last step (`TrinaAX-server-<version>-linux-<arch>`, where `install-linux.sh` is):

```sh
sudo ./install-linux.sh install --from . --engine claude --engine codex
sudo mycel-ctl status
```

The installer creates `axserver` and `axagent` (and, with the dev environment on, `axrun` for the AI's `box_shell` commands, which cannot reach the database, secrets or config; updates move existing servers to it on their own, see [the decision](decisions/20261202-devenv-run-account.md)), installs into `/var/lib/mycel`, configures sandbox/firewall and systemd units (`mycel-server`, `mycel-launcher`, firewall and update timers). It downloads pinned engine binaries. Default app port: 47820, loopback. `--id`, `--port`, `--proxy-port` and `--no-auto-update` are advanced options; preserve the same install identity when maintaining it. `--id` cannot be `system`, `user`, `machine` or `capsule` (systemd's own slices).

### System packages

The installer takes its system packages from one list in the kit (`app/<version>/root/packages.json`, `scripts/system/packages.json` in the repository). The hosted servers' image installs from the same list, so a default install has the same packages as a hosted server.

- **Always** (also with `--minimal`): what the server itself uses: bubblewrap, nftables, poppler-utils, ffmpeg, libheif-examples and a few tools. The install stops when they cannot be installed or are older than the list's minimum version.
- **By default** (left out with `--minimal`): CJK fonts (fonts-noto-cjk), LibreOffice and the Carlito and Caladea fonts that draw the pages of Word, PowerPoint and Excel files the AI looks at (Debian 13: at least the version with the DSA-6635-1 fix), the dev environment's tools (python3, git, build-essential, ripgrep, Debian's chromium …; packages only: the dev environment stays off until `scripts/dev-env/srt/install-srt.sh` turns it on) and the headless browser for HTML to PDF. When they cannot be installed the installer warns and goes on; `repair` tries again.
- **The browser**: Chrome for Testing's `chrome-headless-shell` at the version and SHA-256 the list pins, in `/opt/trina/chrome-headless-shell/<version>/` with a `current` link, root-owned and writable by nobody else. `MYCEL_HTML_PDF_BROWSER` in `/etc/default/<id>` names it. A new version is downloaded (bounded: 8 minutes at most), checked and started once (`--version`) before `current` moves to it; if it does not start, the old one stays. The version before stays until the next switch (a print may still use it). A newer browser that another install on the machine put there is kept, unless the list revokes that version (`"revoked"`: a bad pin rolled back); then the sync switches back to the pin.
- **Updates**: the list is a root file of every release (`root/packages.json`, its Linux part only), so a release that changes it is a root update; a change of only the office Mac's download is not. After the root files and the app are in, `mycel-ctl update` starts the sync (`packages.sh sync`: missing packages, then the browser) as a systemd unit of its own, `<id>-packages-sync.service`, and returns at once: a slow download never counts in the update's time. The sync writes the result to `root/packages.synced`, with the system it ran on (`/etc/os-release` and the machine-id: a reimaged server syncs again); `sudo mycel-ctl status` and Admin › System › Diagnostics ("System packages") show it. The update timer also syncs, in the update window, whenever that record is not of the list in `root/` (for example when an older `mycel-ctl` installed the release). A pending sync never makes the timer take a release the app takes by itself: the timer syncs beside it, without a download. An *incomplete* sync (a download or apt failed, dpkg's lock held for 5 minutes) is tried again by the timer after 6 hours; a *blocked* one needs you (not enough disk space, or a server that may not run apt unattended): the timer leaves it, and your own `sudo mycel-ctl update` or `sudo ./install-linux.sh repair` tries again. Unattended syncs run apt only on servers installed with this installer without `--skip-apt`, and on hosted servers; on a self-hosted server installed before the list they only report what is missing (blocked), and `repair` installs it. During a sync apt runs as a transient systemd unit of its own (`systemd-run`, log in `/var/log/trina-packages-apt.log`), so stopping the update job never interrupts dpkg; it waits for dpkg's lock, checks free space first, and installs the browser's libraries in a transaction of their own. A sync never holds up the app update and never fails it. Until the sync writes `MYCEL_HTML_PDF_BROWSER`, the server finds the browser at `/opt/trina/chrome-headless-shell/current/` by itself.
- **Versions**: the distribution release is pinned (Debian 12 or 13, Ubuntu 24.04), and each package may have a minimum version that is checked after the install. The newest version of that release is installed, security updates included; exact versions are not pinned, because mirrors drop superseded versions.
- `--minimal` is kept for `repair` and `update`; `--no-minimal` adds the default groups back. `--skip-apt` installs no packages (they must be there); the browser is still downloaded unless `--minimal`.

### Behind an HTTP proxy

Use this when the server reaches the internet only through a company proxy (checked on 2026-11-16 with squid on Debian 13, QA TC-2860). Replace `http://proxy.example:3128` with your proxy. The proxy must allow `CONNECT` to port 443 of these hosts: `cdn-aws.deb.debian.org` (or your distribution's mirror), `github.com`, `release-assets.githubusercontent.com`, `registry.npmjs.org`, `nodejs.org`, `storage.googleapis.com`, `pypi.org`, `files.pythonhosted.org`, `downloads.claude.ai`, `updates.trina.app`, and your AI provider (for example `api.anthropic.com`).

1. apt: `sudo` does not pass your shell's proxy variables to apt. Give apt its own setting:

   ```sh
   printf 'Acquire::http::Proxy "http://proxy.example:3128";\nAcquire::https::Proxy "http://proxy.example:3128";\n' | sudo tee /etc/apt/apt.conf.d/95proxy
   ```

2. The installer: set the variables in your shell, then run it with `sudo -E` (without `-E`, `sudo` drops them and the engine and package downloads fail):

   ```sh
   export https_proxy=http://proxy.example:3128 http_proxy=http://proxy.example:3128 no_proxy=127.0.0.1,localhost
   export HTTPS_PROXY=$https_proxy HTTP_PROXY=$http_proxy NO_PROXY=$no_proxy
   sudo -E ./install-linux.sh install --from . --engine claude --engine codex
   ```

   Use `sudo -E` also for `repair`, `update` and `sudo -E mycel-ctl update`.

3. The server: add the same variables to `/etc/default/mycel` (the server's environment file; `/etc/default/<id>` with `--id`), then restart the server. Keep `127.0.0.1,localhost` in `NO_PROXY`: the server talks to its own model proxy on 127.0.0.1.

   ```sh
   sudo tee -a /etc/default/mycel <<'ENV'
   HTTPS_PROXY=http://proxy.example:3128
   HTTP_PROXY=http://proxy.example:3128
   NO_PROXY=127.0.0.1,localhost
   https_proxy=http://proxy.example:3128
   http_proxy=http://proxy.example:3128
   no_proxy=127.0.0.1,localhost
   ENV
   sudo systemctl restart mycel-server
   ```

   Without this, the AI key check stays at "Checking…" and answers stay at "Thinking…". With it, the AI calls go through the proxy. The release feed check uses the same variables: if Admin › System says "Could not reach the update server", check that the proxy allows `updates.trina.app`.

4. The root update timer (`mycel-update.service`) does not read `/etc/default/mycel`. Give it the proxy with a drop-in:

   ```sh
   sudo mkdir -p /etc/systemd/system/mycel-update.service.d
   printf '[Service]\nEnvironment=HTTPS_PROXY=http://proxy.example:3128 NO_PROXY=127.0.0.1,localhost\n' | sudo tee /etc/systemd/system/mycel-update.service.d/proxy.conf
   sudo systemctl daemon-reload
   ```

Not through the proxy yet: the server's check of its own public address (`https://updates.trina.app/ip`) and the web pages the AI opens connect directly. Behind a proxy that is the only way out, Admin › System says "Public address of the server: Not known": every web address the AI opens asks a person, and scheduled tasks open none. Admin › System says "Not checked yet" before the server's first check of the release feed, and "Could not reach the update server" when a check failed (for example when the proxy does not allow `updates.trina.app`).

## First run

The server has no screen, so you open the setup page from your own computer through an SSH tunnel:

```sh
# On the server: show the setup code (keep it private)
sudo cat /var/lib/mycel/setup/code
# On your computer: open the tunnel and leave this window open
ssh -L 47820:127.0.0.1:47820 <server>
# On your computer, in a browser: http://127.0.0.1:47820/setup?token=<setup code>
```

Then create the owner, team name and language; verify the team timezone. Once the owner exists the code is spent: the server deletes `data/setup-token`, and the next repair or update (or an uninstall that keeps the data) deletes `setup/code`.

Then follow **permissions → AI connection → invite the team → first skill → first backup**:

1. Admin → Groups/Folders: assign sources and verify access with two pilot accounts.
2. Owner → Admin → AI providers: connect an authorized Claude or Codex account/API key. On fresh teams one company connection can serve the whole team by default; saved choices persist. Personal connections take priority; connection consent is separate. This setting is not permission under provider terms. Use HTTPS for credential setup.
3. Configure an HTTPS address before inviting colleagues. A separately installed tunnel/reverse proxy must reach `127.0.0.1:47820`; register its hostname with `sudo ./install-linux.sh repair --public-host team.example.com`. Tunnel credentials are managed outside this installer. Official relay registration needs an issued connection code; it is not a free hostname signup.
4. Invite a small group, copy a [starter skill](../examples/README.md), and review its result against sources.
5. Make a backup and practice [restore](BACKUP-RESTORE.md) before real rollout.

Claude Code on other models (DeepSeek, Kimi, GLM and others through OpenRouter or a provider's Anthropic-compatible API): set `engine.anthropicGateway` in `/var/lib/mycel/config/server.json`, restart with `sudo systemctl restart mycel-server`, and add the gateway's key in Admin → AI providers. Conversations then go to the gateway provider and the model's vendor, and Claude subscription connections are off. [Anthropic-compatible gateway](CONFIGURATION.md#anthropic-compatible-gateway).

## Upgrade and rollback

Read the [latest release](https://github.com/trina-app/trina-ax/releases/latest) and admin actions, make a full backup plus an encrypted off-host archive, then review diagnostics. The signed Trina feed is `https://updates.trina.app/server/stable.json`. App-only updates can apply during the configured window when no answers are running; root changes require the update timer or `sudo mycel-ctl update`. The update timer checks every 15 minutes and installs a root release only inside the team's update window (Admin › Settings › Update time, in the team time zone; 03:00–05:00 when empty) while no answer is running. It waits for a quiet moment instead of interrupting answers (at most an hour per check, then the next check or the next night); after three days without one it installs in the next window after waiting at most 10 minutes. A check outside the window ends at once, without network. A server whose root files (`root/VERSION`) are older than the feed's `rootSince` (the oldest release with the same root files) gets the root update, so skipping a root release is safe; one at `rootSince` or newer takes the release as an app update. (`needsRoot` stays true while `rootSince` is newer than 0.2.18, for servers on 0.2.18 or older, which read nothing else.) A release whose app failed or was rolled back after its root files went in is not tried again by the timer for 20 hours (the next day's window), then 44 and 92 hours after more failures in a row, at most a week; a failure before the root files went in (a download cut short, a hash that does not match, a full disk) waits 1 hour, doubling up to 20 (`root/update-failed.json`). The server's own updater leaves such a release to the timer. `sudo mycel-ctl status` says until when (Admin › Diagnostics too once the app is 0.2.19 or newer), `sudo mycel-ctl update` tries at once, and a newer release ends the wait. When the app was rolled back to 0.2.18 or older, which cannot tell the timer the team's window, the `admin.js` of the root files' version (`root/VERSION`) reads it. `sudo mycel-ctl auto-update off|on` turns automatic updates off or on (the timer and `server.json` `update.auto` together; installer: `--no-auto-update` / `--auto-update`); repair and update keep the timer as it is. `sudo mycel-ctl status` and Admin › Diagnostics warn while automatic updates are off. Check `sudo mycel-ctl status` afterward and test login and a permitted file. Admin › Home shows the owner a new version with when it installs ("Version … installs automatically tonight at 22:00–01:00", in the team time zone); with automatic updates off the same line has an "Install now" button, and a release that needs root says the update timer installs it. What an update leaves for an admin to do (for example turning on the HWP plugin) also shows on Admin › Home with a button and "Not needed".

The update timer and `sudo mycel-ctl update` without `--version` install the feed's release only when it is newer than the app that runs, in the same version order as the app's own updater (a server on a pre-release such as 0.2.18-pre.1 skips a 0.2.17 feed and says so); to go back on purpose, give the version: `sudo mycel-ctl update --version <version>` (newer root files stay).

A new stable release does not reach every server on the same night (staged roll-out): about 10% of servers take it automatically on the first day after it was published, about 50% on the second, and all of them from the third, so a bad release reaches few teams. Each server works out its turn itself from its install id (`MYCEL_INSTALL_ID`, else the id the app made) and a value chosen anew for every release, counted from the feed's signed `publishedAt`; the app's own updater, the update timer and office Macs keep the same rule, and a server installs in its next update window once its turn has come. A server whose install id cannot be read is in the last wave (100%). A release published while the previous one is still in its stages continues them, so several releases a few hours apart still reach every server within two days of the first. The beta channel, an urgent release (`urgent`) and an administrator's update (Admin › System › Update, `sudo mycel-ctl update`) do not wait. While a server waits, `sudo mycel-ctl status` says "this server's turn comes at …" and the app's update status (`GET /api/admin/update`) has `turnAt`. Servers on 0.4.0-beta.2 or older do not know the rule and take a release at once, as before.

For manual updates, download and verify the new kit as above, then use `sudo ./install-linux.sh update --from .`. An update (and `repair`) first installs everything new while the team server keeps running: the list's system packages, the headless browser, the Google Workspace library and any engine named with `--engine`. Only then does it stop the server, switch `app/current` and start it again, which usually takes well under a minute. The whole run can take up to about 10 minutes when a release adds many packages (the first update to 0.5 on a server installed with 0.4 adds about 1 GB: build tools, Chromium's libraries, CJK fonts and the browser) or when the network is slow. Later updates without new packages take a minute or two. `./install-linux.sh check --from .` lists what the kit installs and changes nothing. Before it installs anything, the installer checks the free space on the install folder's disk (the new version's copy, root's files, the copy of the database the server makes before it migrates, and a 512 MB margin). When it is short, it says "it needs about X GB free, it has Y GB" and stops with nothing changed, and the server keeps running. The new version is copied while the server runs, into a root-only folder (`.install-stage`). If anything fails after the server stopped, the installer puts `root/` back as it was (`root/VERSION` included), removes the version folder it added, starts the units that ran before and exits non-zero (QA TC-339: a full disk used to leave both units stopped). A failure after `app/current` switched, or in the last steps (engine firewall, units) of a run that does not switch, keeps the new root files, puts in units made from them if that step had not run, and starts the units again; an earlier run's half copy (`app/versions/<version>.partial`) is removed before the new copy; the bootstrap goes back to the previous version if the new one does not start. `sudo mycel-ctl update` checks the same way before it downloads and says how much space it needs and has. A startup failure can roll the app back; it does **not** undo database migrations or file changes. Do not assume an older binary can read every future database. To go back to the version before an update, follow [Going back to the version before an update](BACKUP-RESTORE.md#going-back-to-the-version-before-an-update-linux): turn automatic updates off, stage the database copy from just before the update, then `sudo mycel-ctl update --version <old version>` at once. A plain restart would start the new version and change the copy again. If an update stopped halfway (a reset or power cut while root programs were replaced), `sudo mycel-ctl status` says "AN UPDATE DID NOT FINISH": run the same command again. After an update from a kit, that is `sudo ./install-linux.sh update --from .` in the kit's folder; otherwise `sudo mycel-ctl update`. When the kit was newer than the feed, `sudo mycel-ctl update` alone cannot finish it and says so. This release's installer replaces `mycel-ctl` first, and so does `mycel-ctl update` from this release's `mycel-ctl` on, so then the check is there once anything changed. An update from 0.4.x through `mycel-ctl update` or the update timer still runs 0.4's `mycel-ctl` and its order; if it stops halfway, `sudo mycel-ctl update` still finishes it, because the feed's release is newer.

### AI engines follow the kit

Each release pins the Claude Code and Codex versions it was tested with (`engines.lock.json`; root keeps its own copy in `root/engines.lock.json`). Every `sudo mycel-ctl update` (the update timer, an administrator, the hosting service) installs the pinned engines of the release it brings, so a server that updates itself also gets new engines:

- **Before anything changes:** while the server runs, each engine comes from its official address only (`downloads.claude.ai`, `github.com/openai/codex/releases`) or the host's read-only cache, and must match the pin's SHA-256 and size and be a Linux program of this machine. It is placed in `app/engines/<name>/<sha12>/` and must answer `--version` with the pinned version, run as the engine account in the sandbox without network.
- **The switch:** at the same quiet moment as the app's switch (no answer running), `app/engines/<name>/current` moves to the new engine. When the server already runs the release (the first update with this feature, or an update by the installer without `--engine`), the engines catch up on the next check in the update window, and the launcher starts each new engine once in the turn sandbox; one that does not start goes back at once.
- **Going back:** after the switch the bootstrap starts each new engine with `--version` together with its usual check. An engine this update installed that does not start rolls the version back, and the engines go back with it. When the app goes back to an older version (a failed start, or Admin › System › Update › Roll back later), its engines come back too while their folder is kept (the server keeps the last switch's engine folders while a previous version is kept); when that folder is gone, the newer engine stays and Diagnostics says so.
- **When an engine fails:** the app update still goes on with the engines it has (an app works with the pins of the release before and after it). The update timer tries the same pin again after 20 hours; `sudo mycel-ctl update` tries at once. Nothing switches until every check passed.
- **Your own engine:** an engine installed with `--engine claude=FILE` (or `codex=FILE`) on a self-install is left as it is and is marked "your own file" in `sudo mycel-ctl status` and Diagnostics. `sudo ./install-linux.sh update --from . --engine claude` puts the pinned one back, and it follows the kit from then on. A Codex installed before this feature counts as your own until that command runs once.
- **Where to look:** one line per engine step in the update's journal (`journalctl -u <id>-update`), the `engines` list in `sudo mycel-ctl update --json` and `root/update-last.json`, an `engines:` line in `sudo mycel-ctl status`, and the row **AI engine update** in Admin › System › Diagnostics (warning at most, never an error). Reasons never carry URL queries, passwords of a proxy address or the engine's own output.
- **Root files from before this feature:** a server whose root files have no `root/engines.lock.json` keeps its engines as they are, and Diagnostics says **needs_root**: the next root update (the update timer, or `sudo mycel-ctl update`) brings the copy. A release that moves a pin is a root release, so a self-install with the update timer off (`sudo mycel-ctl auto-update off`) does not get those releases until an administrator runs `sudo mycel-ctl update`.

### Kept versions

Every update brings one version folder, `app/versions/<version>` (about 540 MB unpacked). Ten minutes after the server starts (when the bootstrap has confirmed the new version) and then every hour, the server account removes what roll-back cannot use; there is no root step.

- **Kept:** the current version (`app/current`); the previous one (`previous` in `app/state.json`: Admin › System › Update › Roll back, and where the bootstrap goes when the current version no longer verifies); the newest version downloaded but not applied yet; a version folder newer than the current one changed in the last 24 hours (one `mycel-ctl update` or the installer has just brought in and is switching to); an older one changed in the last hour (a roll-back to it in progress).
- **Removed:** every other version folder; `.staging-*` and `*.partial` left by an update that did not finish, once a day old; engine folders `app/engines/<name>/<sha12>` that `current` no longer points to, a day after the installer changed the engine. Links are never followed, and names that are not versions stay. A folder is first renamed to `.prune-<hex>` and then removed; one left by an interrupted removal goes a day later. One that changed meanwhile and cannot get its name back is kept as `.prune-hold-<hex>` and shown in Diagnostics until you rename or remove it. A folder owned by another account (for example root's, from an installer that was stopped) is reported in Diagnostics and left for root to remove. A folder that is or holds a mount point is never removed.
- A pending update (`pending` in `state.json`) skips that run.
- `app/` is therefore usually 1–1.5 GB (two or three versions and the engines). Admin › System › Diagnostics shows the kept versions and their size ("Kept versions").
- Now, by hand: `trina_admin prune-versions --dry-run` (lists what would go, JSON; also works as root) and `trina_admin prune-versions` (`trina_admin` as in [BACKUP-RESTORE.md](BACKUP-RESTORE.md); not as root).
- The first update to 0.2.16 removes the versions collected so far ten minutes after it: in a test (Debian 13 container) 9 versions, 4.5 GB and about 40,000 files took 5 seconds. A slow disk may take tens of seconds; the server keeps answering meanwhile.
- An older kit put in by the installer (`older`: the running version stays) is kept for one hour only; switch to it within that hour (`admin.js switch <version>`), or later with `sudo mycel-ctl update --version <version>` or the installer again.

### Windows app

The Windows desktop app updates only from its own team server's `/downloads/latest.yml` (every 4 hours; installed when
the app quits). Fifteen minutes after the server starts (an update restarts it) and every 6 hours after that, a Linux
server puts the Windows installer and `latest.yml` of the release it runs into `data/downloads`; Settings › Apps shows
the installer too, and the "Windows app" line of Admin › System › Diagnostics shows the last result. A server whose
automatic updates are off (`--no-auto-update`, `update.auto: false`) asks the feed only when it starts, that is after
you updated it.

- Source: `office/<channel>.json` (signed) on the same feed as the server's. The signature, both files' size and
  SHA-256, and that `latest.yml` names exactly that installer are checked. An app newer than the server waits until
  the server has that release. The signed manifest goes next to the installer as `/downloads/<channel>.json`: the
  Windows app installs an update only when that signed release names the file it downloaded (else it asks the
  release feed, and installs nothing when neither matches).
- One Windows installer is kept (about 110 MB; older ones are removed). Nothing is downloaded when the free space left
  afterwards would be under the team folder's write reserve (512 MB or 2% of the disk, whichever is larger). A newer
  installer put there by hand stays.
- Windows apps already installed need nothing: they pick up the new version at their next check.
- Now, by hand: `trina_admin desktop-refresh` (`trina_admin` as in [BACKUP-RESTORE.md](BACKUP-RESTORE.md); JSON; not as
  root). A version whose files did not match is tried again a day later; `--force` tries at once.
- A server without internet: on another computer download the server's channel file
  `https://updates.trina.app/office/stable.json` (`beta.json` on the beta channel) and the Windows installer and
  `latest.yml` it names (`office/<version>/`), put them in one folder the server account can read and run
  `trina_admin desktop-refresh --from /full/path` (not a relative path: `trina_admin` runs from `/`). The same checks
  apply. A release newer than the server is not offered (`ahead`): update the server first. The command exits non-zero
  unless the result is `offered`, `current` or `newer` (a newer installer put there by hand).
- When the channel has already moved on to a newer release, the server takes its own release's signed manifest
  instead (`office/<version>/<channel>.json`, kept on the feed for every release from 0.2.19 on).
- Office mode (Mac) does the same with its own update agent. A hosted tenant does only the run after each start (the
  hosted service's update restarts it), from its own feed; its owner sees the result in Diagnostics.

## Memory limit of the server

The server unit (`<id>-server.service`) may use at most 75% of the machine's memory, without swap
(`MemoryMax=75%`, `MemorySwapMax=0`). It is a safety net: if the server ever keeps memory it should have given back,
the kernel ends it at that limit and it starts again within seconds, instead of the whole machine running out of memory
and hanging. Normal use stays well below it (uploads, document converters and printing have their own smaller limits).
The update that brings this changes the unit: it is a root update (the update timer, or `sudo mycel-ctl update`), and
the limit applies at the latest when the server restarts. A hosted plan sets its own server limit, which wins (the
"no swap" applies there too). To check:
`systemctl show <id>-server -p MemoryMax`.

## Safe PowerPoint (safe operations 1A, optional)

Confidential-document PowerPoint ([SAFE-OPS-1A](SAFE-OPS-1A.md)) is off by default:

```sh
sudo mycel-ctl safe-ops on       # checks, root-owned programs, MYCEL_SAFE_OPS_1A=1, group limits, restart
sudo mycel-ctl safe-ops status   # ready, or what is missing
sudo mycel-ctl safe-ops off
```

The server and the AI engines always run in one group, `mycel.slice`. Only while 1A is on does it get limits: memory
`min(4 GiB, server memory − 512 MiB)`, no swap, 512 tasks, at most 4 CPUs; the whole team runs inside them while 1A is
on, even on a larger server. Servers with less than 2304 MiB of memory are refused. 1A jobs run only root-owned
programs: the installer and `mycel-ctl update` keep root-owned copies of `mycel-safeops` and `pandoc` in
`/var/lib/mycel/root/safe-ops/`, from verified kits and bundles only (an `--allow-unsigned` install without them needs
`sudo ./install-linux.sh update --from <kit>`). Turning 1A on or off restarts the server and the launcher. Chats that
ran a 1A job keep web, connectors and the browser off afterwards; other chats get them back when 1A is off. Admin ›
System › Diagnostics shows "Safe PowerPoint (1A)": ready, or what is missing and the command to fix it.

## Backup, restore, uninstall

See [BACKUP-RESTORE.md](BACKUP-RESTORE.md) for DB-only restore, team files, encrypted archives, going back after an update, and [a new server from the archive](BACKUP-RESTORE.md#linux-a-new-server-from-the-archive) when the old one is lost. Local backups are on the same disk and are not disaster recovery by themselves.

```sh
sudo ./install-linux.sh uninstall
```

This removes services/app components while retaining data, and the `MYCEL_SAFE_OPS_1A` and `MYCEL_HTML_PDF_BROWSER` lines of `/etc/default/<id>` (a reinstall starts with 1A off; the file's other lines stay). The apt packages and the browser in `/opt/trina` stay: other installs may use them. Only after verifying an off-host recovery copy, `uninstall --purge` also removes data/accounts. Confirm the installer identity and path before removal; never use demo cleanup on a production directory.

## Troubleshooting and FAQ

Use Admin → System → Diagnostics and `sudo mycel-ctl status`. A server that runs but stops answering: the bootstrap asks `/api/health` every 30 seconds and counts 10 failures in a row (about 5 minutes) as a hang. It restarts the server (`watchdog:` lines in `journalctl -u mycel-server`), at most 3 times an hour (`"watchdog": {"kill": false}` in `server.json` makes it only log the hang, no restart needed), after which `sudo mycel-ctl status` says `SERVER HANGS` until the server answers again; restart it yourself then with `sudo systemctl restart mycel-server` ([Configuration](CONFIGURATION.md)). Locally inspect `journalctl -u mycel-server -u mycel-launcher -n 100`; redact before sharing. If there is no systemd, use a suitable VM. Ubuntu sandbox/AppArmor problems should be repaired with the installer, not by disabling isolation. [Troubleshooting](TROUBLESHOOTING.md) · [FAQ](FAQ.md) · [Configuration](CONFIGURATION.md).

Source-built unsigned kits are an advanced development path: derive a unique `-dev` version from the source version, review the bundle and explicitly accept its unsigned status on a disposable host. They are not the normal update path. [Developer guide](DEVELOPMENT.md).

When answers hang or the screen freezes, Admin → System → Health → **Restart…** (owners and admins) restarts **The AI only** (the launcher) or **All of Trina AX**, when answers finish (at most 10 minutes) or, for the owner, right away; at most 5 times an hour, each in the Activity log. Over SSH: `sudo systemctl restart mycel-server`.

## Build a kit from source (developers)

For developers only. To install a published release, use [Download, verify, check](#download-verify-check) and [Install](#install) instead.

On a Linux machine of the server's architecture with git, curl, unzip, xz-utils, zstd, build-essential, cmake, Go
(`native/go.mod`) and Bun 1.3.12; Node.js is not needed:

```sh
git clone https://github.com/trina-app/trina-ax.git && cd trina-ax
bun install --frozen-lockfile --ignore-scripts   # the server kit needs no package install scripts
ARCHS=amd64 bash native/build.sh                  # ARCHS=arm64 on ARM
bash scripts/linux/build-whisper.sh --arch amd64 --out dist/whisper
bun run build:web
bun scripts/build-bundle.ts --os linux --arch amd64 --version 0.2.9-dev.1 --whisper-dir dist/whisper --out dist/linux
cd dist/linux && sudo ./install-linux.sh install --from . --allow-unsigned --engine claude
```

Without `--ignore-scripts`, `bun install` runs install scripts with bun's stand-in for `node`
(`/tmp/bun-node-*/node`); if that points to a bun that was deleted, it stops with `node: command not found`
(`electron-winstaller` exited with 127). Use `--ignore-scripts` or delete that folder. A self-built kit is unsigned,
hence `--allow-unsigned`. Repair and update keep that setting: after moving to signed releases, turn it off with
`sudo mycel-ctl allow-unsigned off` (installer: `--require-signed`). `sudo mycel-ctl status` and Admin › Diagnostics warn
while it is on.
