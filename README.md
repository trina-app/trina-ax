# Trina AX

Trina AX runs the real Claude Code or Codex CLI on one server for a whole team. Every tool call runs as the person who asked, so a prompt injection in one person's PDF can't use anyone else's access.

**[Live demo, AI on, no sign-up](https://demo.trina.app)** · [Video (80 s)](https://youtu.be/-Nd5EiLh6z8) · [Install](#install) · [Threat model](#threat-model) · [Design write-up](docs/how-permissions-work.md) · AGPL-3.0, no CLA, self-hosting free, no seat limit

**Try it first:** [demo.trina.app](https://demo.trina.app), AI on, no sign-up, on your own copy of a made-up company. The CEO names a salary file in #Everyone. As Mina in Marketing, ask for it directly or hide the request in a pasted review. Either way, Mina's AI can't open the file, and the Leadership folder isn't in her file list. Click **Switch person** to become Daniel, the CEO, and the same question gets the salary bands.

**Tested as if the injection already won.** On every merge that touches code, CI acts as a hijacked engine signed in as Alice, on amd64 and arm64 ([a recent run](https://github.com/trina-app/trina-ax/actions/runs/47526348600)):

| What the hijacked engine tries | Tries | Got through |
| --- | --- | --- |
| Read, list, grep, glob or write Bob's and Finance's files with path tricks: `../`, %2f, look-alike letters, NFD, null bytes, symlinks, hard links, `/proc/self/root` ([cases](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/fuzz/cases.ts)) | 1,186 | 0 |
| From inside the sandbox: a stolen turn token, the server API, cloud metadata, DNS, the database file, other chats ([checks](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts)) | 53 checks | 0 (53 of 53 passed) |

<img src="docs/images/readme/v10/same-question.png" width="100%" alt="The same question in the demo. Mina in Marketing asks for the salary file and her AI cannot open it. Daniel the CEO asks the same thing and gets the salary bands.">

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v5/engine-tools-dark.png"><img src="docs/images/readme/v5/engine-tools-light.png" width="100%" alt="Mina asks. The engine, Claude Code or Codex, has its own tools (Bash, Read, Edit, shell) turned off and can only call a Trina tool such as read file. The Trina server adds who asked, as Mina, which the AI cannot change or choose. One permission check runs: the Sales folder is allowed, Finance is blocked."></picture>

## How it works

1. **Claude Code's permission rules cover tools and paths, not people.** On a shared server every allowed Bash, Read or Edit call runs as the server's OS account, whoever asked.
2. **Turning tools off takes more than a flag.** Deny Bash alone and Claude Code turns Glob and Grep back on as default tools ([`claude.ts:41-45`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L41-L45)). Codex's server-side model catalog gave the model an exec tool despite our feature flags. The model ran `id` and read a file outside the team folder ([`codex.ts:4-7`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L4-L7)).
3. **So both CLIs run with their shell and file tools off** and act only through Trina's tools on an MCP socket. A model proxy re-checks the tool names in every model request from either CLI, sub-agents included.
4. **The server, not the model, says who asked.** Each answer runs in a fresh engine process with a random token the model never sees. The socket maps every call to the person who asked, using that token plus the kernel's peer credentials. No tool takes the asker as an argument, and one function decides every file access through the tools.
5. **We don't try to detect prompt injection.** It can misuse the asker's own access, but through Trina's tools it can't reach anyone else's. On Linux the engine also runs as its own account in bubblewrap, Landlock and seccomp and can reach only the model proxy.

## Install

**Self-host with Docker** (Linux, or a Mac with OrbStack):

```sh
git clone https://github.com/trina-app/trina-ax.git && cd trina-ax/docker
cp env.example .env && docker compose up -d --build
# the first start downloads the AI engine; wait until `docker compose ps` shows healthy
docker compose exec trina-ax trina-ax-setup-link   # open the link and create the owner
```

Docker is newer and less tested than the Linux install. On a remote server, open the link through `ssh -L 47820:127.0.0.1:47820 <server>`. On an Ubuntu 24.04 host, Docker needs [one host setting](docs/INSTALL-DOCKER.md#ubuntu-2404-hosts) first (the native Linux install does not).

**Linux server** (the main install; Docker and a Windows PC's WSL2 run the same sandbox): Debian 12/13 or Ubuntu 24.04, systemd with cgroup v2, amd64 or arm64, 4 GB RAM, 20 GB disk. [Linux guide](docs/INSTALL-LINUX.en.md) · [Docker guide](docs/INSTALL-DOCKER.md) · [Windows PC](docs/INSTALL-WINDOWS.md) · [Office Mac](docs/OFFICE.en.md)

The team connects one API key (Anthropic or OpenAI) that everyone's questions use, with token limits per person, group or team. Use a Claude or ChatGPT plan only where its terms allow team use.

## What we found locking the CLIs down

Two comments in our code explain the deny list and the Codex lockdown.

```ts
// server/src/engine/claude.ts:41-45
 * Claude Code's built-in tools that are denied outright (--disallowedTools), on top of --tools naming only WebSearch
 * (and Agent). A deny rule holds in every permission mode and in every sub-agent; it is the second layer under the
 * tool list, for whatever a Claude Code change, a definition's `tools` (Glob / Grep come back to a child that lists
 * them and not Bash) or a fork would bring back. Glob and Grep must be here with Bash: denying Bash alone makes them
 * default tools again. Every name exists in the pinned 2.1.305 (plan review, 2026-10-30); Agent(fork) is the fork.
```

```ts
// server/src/engine/codex.ts:4-7
//  - `--disable <feature>` did not remove tools in exec mode; `-c features.<name>=false` did
//  - the server-side model catalog sets tool_mode "code_mode_only" + shell_type "unified_exec", which gives the
//    model an exec tool regardless of features (it ran `id` and read a file outside the team folder) -> we pass
//    a local catalog (model_catalog_json) with shell_type "disabled", node_repl disabled, no experimental tools.
```

We found two more. Built-in plugins load even with `--setting-sources ''`, so every known one is switched off by name, and a plugin that still loads stops the turn. And a sub-agent's tool list is decided inside Claude Code and visible nowhere else, which is why the model proxy checks every model request's tools by exact name.

## The check that says who asked

The engine's MCP bridge reads the turn token from a file, deletes the file and sends the token as the first line on the tool socket. A small gate reads the connecting process's uid and session from the kernel. This is the whole check ([`turns.ts:146-157`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/turns.ts#L146-L157)):

```ts
// server/src/turns.ts:146-157
async authenticate(token: unknown, peer: Peer, waitMs = 3000, seen?: (t: Turn) => void): Promise<Turn | string> {
  if (typeof token !== 'string' || token.length < 20) return 'missing token'
  const t = this.byHash.get(h(token))
  if (!t || t.revoked) return 'unknown or expired token'
  seen?.(t)
  if (peer.uid !== this.agentUid) return `peer uid ${peer.uid} is not the engine account`
  if (t.pgid === null) await new Promise<void>((res) => { t.waiters.push(res); setTimeout(res, waitMs) })
  if (t.revoked) return 'turn ended'
  if (t.pgid === null) return 'turn engine not started'
  if (peer.sid !== t.pgid) return `peer process ${peer.pid} is not part of this turn's engine (session ${peer.sid} != ${t.pgid})`
  return t
}
```

Every later call on that connection runs as the person who started the turn. No tool input says who is calling. One function decides every file access through the tools (the optional `box_shell` command tool gets sandbox mounts built from the same rules), and a path the person can't open returns "not found or no access", the same as one that doesn't exist, so the AI can't probe for hidden folders ([`authorize.ts:77-84`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/authorize.ts#L77-L84), [test](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/unit/policy.test.ts#L59)).

## Threat model

The engine and everything the model writes are untrusted. The boundary is the tool socket. The engine can ask, and the server decides. Code links point to the exact lines at commit [`72df64f762`](https://github.com/trina-app/trina-ax/tree/72df64f7629d545c3c8144175d413637ba873854), and the Codex name check to [`1bfab9d652`](https://github.com/trina-app/trina-ax/tree/1bfab9d65252f673c359d7f04096678f502f33e3).

| Attacker | What they could try | What stops it | Evidence |
| --- | --- | --- | --- |
| A prompt injection in a file, page or message the AI reads | Read another person's files with a Trina tool | Every call runs as the asker and goes through the one permission check | [`mcp/socket.ts:112`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/mcp/socket.ts#L112-L116), [`policy/authorize.ts:57`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/authorize.ts#L57-L69) |
| Same | Use Bash, Read or a shell to go around the tools | Built-ins off by flags and settings. The model proxy refuses Claude and Codex requests with tool names outside the turn's set | [`engine/claude.ts:259`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L259-L272), [`proxy/model-proxy.ts:155`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/proxy/model-proxy.ts#L155-L177), [`proxy/codex-path.ts:130`](https://github.com/trina-app/trina-ax/blob/1bfab9d65252f673c359d7f04096678f502f33e3/server/src/proxy/codex-path.ts#L130-L156) |
| Same | Claim to be someone else in a tool call | No tool takes an identity. The person comes from the turn token | [`turns.ts:146`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/turns.ts#L146-L157) |
| Code running in a compromised engine (Linux) | Read the team folder, database, other chats | bwrap shows only this chat folder. The files belong to another account | [`sandbox_linux.go:297`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L297-L386) |
| Same | Use a stolen turn token | Token is checked against the engine uid and the turn's process session | [`turns.ts:151`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/turns.ts#L151-L155) |
| Same | Reach the network, the server API or cloud metadata | nftables lets the engine uid reach only the model proxy port. Each turn has its own network namespace | [`firewall.go:112`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-ctl/firewall.go#L112-L125) |

CI runs a Linux attack suite (amd64 and arm64) that probes from inside a turn as the engine account, and a red run blocks the release. A fake engine makes the calls instead of Claude Code or Codex, so it shows what a hijacked model can reach, not how often a model gets hijacked. Run the path fuzzer yourself: `bun install --frozen-lockfile && bash native/build.sh && bun run test:fuzz:fast` (1,168 calls on macOS, which skips the case-sensitive cases). [The full write-up](docs/how-permissions-work.md) covers the process model, the token, the path checks and the sandbox, with every claim linked to code.

## Where it stops

- The engine account and the bubblewrap, Landlock and seccomp sandbox are Linux-only (Docker and a Windows PC's WSL2 included). An office Mac runs the engine as the logged-in user, in a macOS sandbox profile.
- Whoever runs the server can read stored files and chats. On teams Trina hosts, that includes Trina's operators.
- Self-hosting is not offline: what a request needs goes to the AI provider you connect. The server also asks `updates.trina.app` for its own public address every 30 minutes (`MYCEL_EXIT_ADDRESS_CHECK=off` turns that off).
- New Trina teams choose how to connect AI (an API key is listed first): subscription sharing is off until the owner turns it on, or an admin does (owners are told). Turn it on (one Claude or ChatGPT plan answering for the whole team) only where that plan's terms allow team use; this software setting does not grant permission under Anthropic's or OpenAI's terms. [Connection details](docs/FAQ.md)
- The checks decide what may be read and saved where. They do not filter what the model writes in its answer.
- Trina AX has no security certification and is in heavy development.

## What a team gets on top

- **One team drive.** Company-wide, group, project and personal folders, shared like Google Drive. Everyone's AI starts from the team's files and opens only what that person may open.
- **Team skills.** Write a `SKILL.md`, or bring the skills in your `.claude` or `.codex` folder. A skill never gives extra access.
- **Pick up where a teammate left off.** Open a teammate's AI session in a team project to see what they asked and how the AI did it, and keep going from there. Each new answer runs in your own engine session with your own access. Theirs is never resumed.
- **Connected apps.** Google, Slack, GitHub, Notion, Linear, or any MCP server by its address.
- **Every device.** Browser, Mac, Windows, Linux, iPhone and Android.

## License

[AGPL-3.0-only](LICENSE): if you offer a modified version over a network, offer its source to those users. The cloud protocol is MIT ([license](shared/src/cloud-protocol/LICENSE)). [Notices](NOTICE) · [Third-party notices](docs/THIRD-PARTY-NOTICES.md)

Claude Code and Codex have their own terms. This project is not endorsed by Anthropic or OpenAI. Claude is a trademark of Anthropic.

[Docs](docs/README.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Discord](https://discord.gg/zUVfSR8MVk)
