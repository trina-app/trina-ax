---
title: Install
description: Choose between Trina hosting, a Linux server, a Windows PC, an office Mac and the local demo, and get each one running.
---

There are five ways to run Trina AX. Pick the one that fits who will look after it. One installation is one team.

| | Trina hosting | Linux server | Windows PC | Office Mac | Local demo |
|---|---|---|---|---|---|
| **Best for** | Teams without IT | Teams with an IT owner | A small office with a PC that stays on | A small office with a dedicated Mac | Looking around |
| **Who runs it** | Trina, in AWS Seoul, Virginia or Singapore | Your IT | The person whose Windows account keeps it | Your office operator | You |
| **AI** | Your authorized Claude or OpenAI connection | Same | Same | Claude (no Codex) | Off |
| **OS isolation** | Yes | Yes | Yes, in Linux inside Windows (WSL2); runs while that account is signed in | Runs as the signed-in user | No |
| **Reach from outside the office** | Yes | Your network setup | Your own domain with a tunnel ([steps](windows-pc.md#connect-your-own-domain-with-cloudflare-tunnel)) | Optional: a Tailscale address (devices on your tailnet, no certificate to install) or a Cloudflare Tunnel address | No |

## Get started

Choose a setup below.

:::tabs
@tab Linux server
A Linux server or VM runs Trina AX with dedicated service accounts and OS isolation.

| Item | Requirement |
|---|---|
| OS | Debian 13 recommended; Debian 12 or Ubuntu 24.04 |
| CPU | amd64 with SSE4.2, or arm64 |
| Memory and disk | 4 GB RAM recommended; at least 20 GB disk plus your files, history and backups |
| System | systemd with cgroup v2. A plain Docker container is not supported. |
| Access | sudo, curl, tar and Python 3 for the checksum check |

:::steps
#### Download and verify the kit
Download `TrinaAX-server-<version>-linux-<arch>.tar.gz` and `SHA256SUMS` from the [latest release](https://github.com/trina-app/trina-ax/releases/latest), compare the checksum, and unpack it. The [Linux guide](../../INSTALL-LINUX.en.md) has a copy-paste script.

#### Check the bundle and the machine
```sh
./app/$V/root/mycel-ctl verify-bundle "./app/$V"
sudo ./install-linux.sh check --from .
```

#### Install
Run it on the server, inside the unpacked kit folder (`TrinaAX-server-<version>-linux-<arch>`).
```sh
sudo ./install-linux.sh install --from . --engine claude --engine codex
sudo mycel-ctl status
```
The installer creates the service accounts, installs into `/var/lib/mycel` and sets up the sandbox, firewall and systemd units. The app listens on `127.0.0.1:47820`. It installs the same system packages as a hosted server, from one list in the kit: CJK fonts, the dev environment's tools (not turned on) and a pinned headless browser for HTML to PDF. `--minimal` installs only what every server needs.

#### Create the owner
On the server, read the setup code: `sudo cat /var/lib/mycel/setup/code`. On your computer, open an SSH tunnel (`ssh -L 47820:127.0.0.1:47820 <server>`) and open `http://127.0.0.1:47820/setup?token=<setup code>` in a browser.

#### Give it an HTTPS address
Put a tunnel or reverse proxy in front of `127.0.0.1:47820`, then register its host name with `sudo ./install-linux.sh repair --public-host team.example.com`.
:::

:::warning
Do not use `--allow-unsigned` for published releases. It is only for kits you built yourself.
:::

:::tip
An AI coding agent (Claude Code, Codex) can do these steps for you. Copy the prompt in [Install with your AI agent](../../INSTALL-LINUX.en.md#install-with-your-ai-agent).
:::

@tab Windows PC
A Windows 11 PC (or Windows 10 22H2) that stays on runs the Linux server inside Windows (WSL2). One script sets it up; it runs while the account that installed it is signed in.

| Item | Requirement |
|---|---|
| Windows | Windows 11 recommended, or Windows 10 version 22H2; 64-bit with virtualization on |
| Memory and disk | 16 GB RAM recommended, 8 GB minimum; 20 GB free on drive C: plus your files |
| Account | A Windows administrator account that stays signed in (a locked screen is fine) |

[Host it on a Windows PC](windows-pc.md) has the four steps. Full guide: [Self-host on a Windows PC](../../INSTALL-WINDOWS.md).

@tab Office Mac
An office Mac runs Trina AX as a dedicated, signed-in macOS user. It stops when that user logs out.

| Item | Requirement |
|---|---|
| macOS | 13 or newer, Apple Silicon or Intel |
| Account | A dedicated signed-in user, with FileVault on |
| AI | Claude Code, installed and signed in separately |

:::steps
#### Download and verify the ZIP
Download `TrinaAX-office-<version>-mac.zip` and `SHA256SUMS` from the [latest release](https://github.com/trina-app/trina-ax/releases/latest), and compare the checksum.

#### Check, then install
```sh
bash "$OFFICE_DIR/office-install.sh" --check-only
bash "$OFFICE_DIR/office-install.sh"
```
No sudo is needed. It installs into `~/TeamAX`. An AI coding agent can do this for you: see [Install with your AI agent](../../OFFICE.en.md#install-with-your-ai-agent).

#### Create the owner
Use the local setup link the installer prints. Office computers then use `https://<Mac-IP>:8443` after trusting the office certificate (`~/TeamAX/teamax card` shows its fingerprint).

#### Reach it from anywhere (optional)
With the Tailscale app signed in on the Mac and HTTPS Certificates on for the tailnet, run `~/TeamAX/teamax tailscale-address on`. Devices on the same tailnet then open the Mac's Tailscale name (MagicDNS) on the port the command prints, from anywhere, with no certificate to install. Create the owner before this: the first-run setup is refused on that address.
:::

Guests (people from outside the team) can't use AI on an office Mac installed this way, without an administrator password. Installing with the admin installer (.pkg) makes it possible. See [Guests](../use/guests.md).

Full guide: [Office Mac](../../OFFICE.en.md).

@tab Trina hosting
Trina runs the team server for you in AWS Seoul, Virginia or Singapore, and installs updates during the maintenance window. You bring an authorized Claude or OpenAI connection.

[See the current plans](https://ax.trina.app/#pricing), or email contact@trina.app.

@tab Local demo
A fictional team on your own computer, with the AI off. It is for looking around, not for real data.

```sh
bun run demo
```

[Follow the quickstart](../get-started/quickstart.md).
:::

## Apps with your own server

People join from the desktop and phone apps by pasting the invite link or the team link into the first screen. A bare name such as `acme` means `acme.trina.app`; a server of your own is entered as its full address, and the apps ask once before they connect to an address Trina does not run. For a server you run yourself:

- **Desktop app**: the address needs a certificate the computer trusts. A self-signed certificate fails the first check. On the office network the app can still pin the office certificate after it first connected through the team address.
- **Phone app**: https with a certificate from a public certificate authority (self-signed certificates and user-installed authorities are not trusted), and `GET /api/health` must answer directly, without a redirect.
- **Phone notifications** go through Trina's push service (`https://push.trina.app`) by default. To turn them off, set `MYCEL_PUSH_GATEWAY=off` (or `''`); to use a gateway of your own, set it to that `https://` address. Without the variable, an owner or admin can also choose this in Settings › Notifications › Phone.
- **Where people find the address**: Settings › Apps and about shows the team address to everyone signed in, with a copy button.
- **Tapped links**: on a `*.trina.app` team, a tapped invite or team link opens the phone app (universal links and app links; every team server serves `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`). The apps declare only `*.trina.app`, so on a domain of your own a tapped link opens the browser; its join page has **Open in the app** (`trina-ax://open?url=…`), which opens the desktop or phone app instead. Either way the app first asks "Connect to {host}?" and loads nothing before the answer.

## After installing

Follow the first-week order: **permissions → AI connection → invite the team → first skill → first backup**. [Read the admin guide](../use/admin.md).
