# How one server keeps everyone's AI apart

Claude Code and Codex are single-user CLIs with a shell. Trina AX runs them for a whole team on one server. This page
explains, with file and line references to the code on `dev`, how that works, where the trust boundary is, and what
it does not protect against. It is written for engineers who want to check the claims.

## TL;DR

1. Every answer starts its own engine process (Claude Code or Codex) for one person. On Linux it runs as a dedicated
   engine account inside bubblewrap, Landlock, seccomp, nftables and a cgroup, and sees only its own chat folder.
2. The engine's own shell and file tools are off: denied by flags, and refused again by the model proxy if a request
   carries them. The only way to touch team files is Trina's MCP tools.
3. Each answer gets a random turn token the model never sees. The MCP socket resolves every tool call to the person who
   asked, from the token plus the kernel's peer credentials. No tool takes "who" as an argument.
4. One function, `authorize()`, decides every file access for people and their AI: folders, groups, projects,
   personal folders. Paths are parsed strictly and walked on disk with no symlinks.
5. Prompt injection can make the AI misuse the asker's own access. It cannot give it another person's access. Server
   operators can still read everything, and office Mac and dev mode have no account isolation.

<picture><source media="(prefers-color-scheme: dark)" srcset="images/how-permissions-work/how-permissions-work-dark.png"><img src="images/how-permissions-work/how-permissions-work-light.png" width="100%" alt="Several people use one Trina server. Each answer runs its own engine process (Claude Code or Codex) inside a Linux sandbox as the engine account, with its built-in tools off. A turn token, read once by the bridge and never shown to the model, goes with every tool call to the MCP socket, which runs the call as the person who asked. One permission check decides each file request against the team drive. Model requests go through the model proxy, which adds the real key."></picture>

## Where the trust boundary is

The engine and everything the model writes are untrusted. The trusted side is the Trina server process (its own OS
account on Linux), the root-owned launcher, gate and sandbox helper, and the model proxy. The boundary is the
tool socket: the engine can ask, the server decides. On Linux the OS enforces it too: the team folder, database and
secrets belong to the server account with mode 0700 (`scripts/install-linux.sh:1038-1041`), and the engine runs as a
different account (`scripts/install-linux.sh:909-915`, `:185` refuses the same name for both).

## Threat model

| Attacker | What they could try | What stops it |
| --- | --- | --- |
| A prompt injection in a file, page or message the AI reads | Read another person's files with a team tool | Every call runs as the asker (`server/src/mcp/socket.ts:116`) and goes through `authorize()` (`server/src/policy/authorize.ts:56-68`) |
| Same | Use Bash, Read or a shell to bypass the tools | Built-ins off by `--tools`/`--disallowedTools`/`--restricted` (`server/src/engine/claude.ts:259-272`), the Codex feature list and locked catalog (`server/src/engine/codex.ts:16-20`, `:57-65`), and the model proxy refusing any request that carries other tools (`server/src/proxy/model-proxy.ts:405-412`) |
| Same | Claim to be someone else in a tool call | No tool takes an identity; the person comes from the turn token (`server/src/turns.ts:146-157`) |
| Same | Exfiltrate what the asker can read | Partly: address rules and cards for the browser, the wider-sharing card for saves. With "Allow all websites" on, not stopped (see section 7) |
| A compromised engine process running code (Linux) | Read the team folder, database, other chats | bwrap shows only this chat folder; the files belong to another account (`native/cmd/mycel-launcher/sandbox_linux.go:309-372`; attack suite checks in `tests/linux/driver.ts:114`, `:171-173`) |
| Same | Steal a turn token and use it from elsewhere | Token checked against the engine uid and the turn's process session (`server/src/turns.ts:151-155`); stolen-token checks in `tests/linux/driver.ts:117`, `:175-176` |
| Same | Reach the network, the server API or cloud metadata | nftables: the engine uid may reach only `127.0.0.1:<proxy port>` (`native/cmd/mycel-ctl/firewall.go:111-115`), plus a private network namespace |
| Same | Read the real AI credential | The engine gets a per-turn proxy token on fd 3; the proxy adds the real key (`native/cmd/mycel-launcher/main.go:20-25`, `server/src/proxy/model-proxy.ts:2-8`) |
| A team member | Read a restricted folder through their AI | Same check as the app's file API; the AI has no access of its own |
| A server operator (root, disk, backups) | Read everything | Nothing. Out of scope (section 8) |

## 1. Process model

**One engine process per answer, not per person and not a daemon.** The chat runtime registers a turn for the asking
person and chat (`server/src/chat/turn.ts:1856`), then builds a launch request
(`server/src/engine/claude.ts:233-332`, `server/src/engine/codex.ts:218-248`). The server cannot start processes as
another account, so it hands the request to `mycel-launcher`, which runs as the engine account and starts the engine
with `setsid`, so the engine's pid is its process group and session id (`native/cmd/mycel-launcher/main.go:1-8`). When
the turn ends the group is killed and the token revoked (`server/src/turns.ts:127-144`).

**OS account.** On Linux the launcher runs as the engine account (`axagent` by default,
`scripts/install-linux.sh:182`). With `--dedicated-account` it refuses to run as root, as the server's uid, or as a
uid that looks like a person (`native/cmd/mycel-launcher/main.go:66-78`).

**Working folder, HOME, env.** Each chat has a folder directly under the agent root, named by the chat id
(`server/src/chat/turn.ts:1866`). The launcher refuses anything else, including hidden names and the Codex login folder
(`native/cmd/mycel-launcher/main.go:690-707`), and opens it as a root handle so planted links are not followed
(`:708-714`). In managed mode the engine gets:

```ts
// server/src/engine/claude.ts:287, 306-308
const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp, ...CLAUDE_LOCK_ENV, ... }
env.HOME = path.join(i.chatDir, '.home')
env.CLAUDE_CONFIG_DIR = path.join(i.chatDir, '.claude')
env.ANTHROPIC_BASE_URL = conf.modelProxy!.baseUrl
```

`CLAUDE_LOCK_ENV` turns off file mentions, attachments, CLAUDE.md, bundled skills, background tasks, git context and
auto memory, and limits sub-agents (`server/src/engine/claude.ts:16-39`). `--setting-sources ''` and a fixed
`--settings` (hooks off, every built-in plugin off) mean no user or project settings load (`:64-67`, `:265-266`).
Codex gets an empty `HOME` and `CODEX_HOME` in the chat folder (`server/src/engine/codex.ts:103-109`, `:235-236`), and
the Linux sandbox binds empty read-only files over every CODEX_HOME file that could change its behaviour
(`native/cmd/mycel-launcher/sandbox_linux.go:290-294`, `:362-369`).

No argv or environment names the chat folder, because any process of the same account can read another's
(`native/cmd/mycel-launcher/main.go:13-18`).

**Credentials.** The engine never holds the real Anthropic or OpenAI credential. It gets a per-turn proxy token on an
inherited pipe (fd 3), never in argv or env (`native/cmd/mycel-launcher/main.go:20-25`;
`server/src/engine/claude.ts:303-305`). Codex gets a placeholder `auth.json` with the same kind of token
(`server/src/engine/codex.ts:27-30`). The model proxy checks the token, the TCP peer's process session and the
budgets, then puts the real credential on the request (`server/src/proxy/model-proxy.ts:2-8`).

**Sessions and resume.** Claude Code's session transcript is not left in the chat folder. The server keeps it in its
own data folder (`server/src/chat/runtime.ts:1278`); the launcher restores it before the turn and collects and removes
it after (`server/src/engine/claude.ts:329-330`). A turn resumes only when the stored session ends exactly where the new
message continues (`server/src/chat/turn.ts:1318-1321`). In a chat several people wrote in, only a session that this
person's own turn wrote is resumed (`:1320-1321`). If the branch holds a file the person can no longer open, the
session is dropped and the turn starts from the database history, where that file is blanked (`:1324-1340`). Codex and
the API engine always start fresh (`:1297`). Shared chats are in section 6.

## 2. Built-in tools are off

Claude Code gets three layers.

1. `--tools` names only WebSearch, plus Agent and ToolSearch when the turn offers them
   (`server/src/engine/claude.ts:261`). The reader launch passes `--tools ''` (`:348`).
2. `--disallowedTools` denies every other built-in by name, `CLAUDE_BUILTIN_DENIED` (`:49-53`), with `--restricted`,
   `--disable-slash-commands`, `--permission-mode dontAsk` and `--strict-mcp-config` (`:264-272`). The comment explains
   why the deny list exists and why it must include Glob and Grep:

   ```ts
   // server/src/engine/claude.ts:41-45
   // A deny rule holds in every permission mode and in every sub-agent; it is the second layer under the
   // tool list, for whatever a Claude Code change, a definition's `tools` (Glob / Grep come back to a child that lists
   // them and not Bash) or a fork would bring back. Glob and Grep must be here with Bash: denying Bash alone makes them
   // default tools again.
   ```

   So "deny Bash" alone was not enough: with Bash denied, Claude Code makes Glob and Grep default tools again, and a
   sub-agent definition that lists them would get them back. A fork would get the main session's whole tool set, so
   `Agent(fork)` is denied too and forks are off (`CLAUDE_CODE_FORK_SUBAGENT: '0'`, `:33`).
3. The model proxy checks the tool list of every model request, from the main AI and every sub-agent, and refuses one
   that carries a tool outside the turn's set (`server/src/proxy/model-proxy.ts:125-146`, `:405-412`). This catches what
   the flags would miss: a sub-agent's tool list is decided inside Claude Code and is visible nowhere else.

Built-in plugins load even with `--setting-sources ''`, so every known one is switched off by name, plus whatever the
installed binary lists itself; a plugin that still loads stops the turn (`server/src/engine/claude.ts:54-63`,
`:213-231`).

Codex. The header of `server/src/engine/codex.ts` records what was found while locking it down:

```ts
// server/src/engine/codex.ts:4-7
//  - `--disable <feature>` did not remove tools in exec mode; `-c features.<name>=false` did
//  - the server-side model catalog sets tool_mode "code_mode_only" + shell_type "unified_exec", which gives the
//    model an exec tool regardless of features (it ran `id` and read a file outside the team folder) -> we pass
//    a local catalog (model_catalog_json) with shell_type "disabled", node_repl disabled, no experimental tools.
```

So Codex gets `-c features.<name>=false` for every entry of `CODEX_DISABLED_FEATURES` (shell, unified exec, code mode,
multi-agent, browser, computer use, hooks, plugins, memories and more; `:16-20`, `:203`), `-s read-only`,
`approval_policy="never"`, `--ignore-user-config`, `--ignore-rules` (`:182-188`), and a locked model catalog where every
model has `shell_type: "disabled"`, `tool_mode: "direct"` and no patch tool (`:67-76`). A catalog that is not locked
that way is refused (`:57-65`). Only our MCP tools are enabled, and their approval is left to our server
(`:204-210`).

## 3. Identity binding

**The token.** When a turn is created the server makes 32 random bytes and keeps only their SHA-256
(`server/src/turns.ts:94-98`). The launcher writes the token to `<chat>/.turn/token` (0600) and clears its own copy
(`native/cmd/mycel-launcher/main.go:750-753`). The engine starts `mycel-bridge` as its MCP server. The bridge reads the
token, deletes the file and sends it as the first line on the tools socket:

```go
// native/cmd/mycel-bridge/main.go:33-45
tokPath := filepath.Join(*turnDir, ".turn", "token")
b, err := os.ReadFile(tokPath)
...
_ = os.Remove(tokPath)
token := strings.TrimSpace(string(b))
c, err := net.Dial("unix", *sock)
...
hello, _ := json.Marshal(map[string]any{"hello": map[string]string{"token": token}})
token = ""
```

The token is never in the system prompt, the messages, argv or the environment. The model has no tool that reads
files in the chat folder (section 2), and the file is gone before the first tool call.

**The socket.** The engine connects to `tools.sock`, served by `mycel-gate`. The gate reads the connecting process's
pid, uid, gid, process group and session from the kernel and forwards them with a secret that only the server knows
(`native/cmd/mycel-gate/main.go:1-5`, `:66-80`). The server accepts a connection only with that secret
(`server/src/mcp/socket.ts:104-109`) and then:

```ts
// server/src/turns.ts:146-157
const t = this.byHash.get(h(token))
if (!t || t.revoked) return 'unknown or expired token'
if (peer.uid !== this.agentUid) return `peer uid ${peer.uid} is not the engine account`
...
if (peer.sid !== t.pgid) return `peer process ${peer.pid} is not part of this turn's engine (session ...)`
```

On success the connection's handler is built for `files.principal(t.userId)`, the turn's person
(`server/src/mcp/socket.ts:112-116`). Every later message on that connection runs as that person. Each call loads the
person again, so a disabled account or shrunk access applies from the next call (`server/src/mcp/protocol.ts:62-70`).
A result that carries file content checks access once more just before it is sent (`server/src/mcp/socket.ts:128`).

**Forging identity.** No tool input has a user field; the person is fixed by the connection. A model that writes "I
am the admin" in an argument changes nothing. A token copied to another process fails the session check, and one used
after the turn ends is unknown. The Linux attack suite tests both, from the attacker's own turn and from a `setsid`
escapee (`tests/linux/attack.sh:20-23`, `tests/linux/driver.ts:175-176`).

**Another path.** A tool call naming a path the person cannot read gets `not found or no access`, the same text as a
missing path, so the AI cannot probe for hidden folders (`server/src/policy/authorize.ts:36`, `:76-83`; test:
`tests/unit/policy.test.ts:59`).

## 4. The single permission check

`authorize()` is "THE permission function. Every tool and every human file API goes through authorize()"
(`server/src/policy/authorize.ts:1`, `:38-106`). It decides on the resolved on-disk names, using `RuleSet.access()`
(`server/src/policy/access.ts:356`), whose one resolution function is `decide()` (`:394-462`):

- `.system/` and server temp names: nobody (`:395-398`).
- `users/<id>/`: write for that person, nothing for anyone else, owner and admins included (`:399-406`).
- Owner and admins: write outside `projects/<name>/`. Inside a project they are judged as a member and need the
  project folder itself first, so nobody reads part of a project without being in its members (`:423-433`).
- Guests: only their one project (`:414-422`), and never write a project's `skills/` (`:459-460`).
- Everyone else: the rules from the path up to the nearest limited folder add up; the widest wins; no rule means no
  access (`:439-457`). Rules name everyone, a role, a group or a person (`:66`).

Path handling (`server/src/policy/resolve.ts`, `server/src/policy/names.ts`):

- Input must be a relative string. Absolute paths, `~`, drive letters, URLs, backslashes, NUL and `..` are refused
  (`resolve.ts:9-26`).
- Names with control, invisible or bidi characters, look-alike slashes, Windows-reserved names, 8.3 short names or
  fullwidth look-alikes are refused (`names.ts:24-42`).
- Each segment is matched to the entry that exists on disk: exact first, then the same name in NFC, then (on a
  case-insensitive volume) case-folded. Two candidates are refused as ambiguous. Every step is `lstat`ed and a
  symbolic link anywhere refuses the path (`resolve.ts:47-77`).
- After the walk, `realpath` must equal the root plus the names found (`resolve.ts:80-85`), and the chain is checked
  again right before a rename or unlink (`:88-100`).
- Creating a name that differs from an existing sibling only by case, Unicode form or width is refused
  (`authorize.ts:94-100`).

Tests: `tests/unit/policy.test.ts:45-90` (symlinks, case, look-alikes, same message for denied and missing).

**Skills.** A skill is a file the AI follows as instructions, and is read through `authorize()` for the asking
person (`server/src/chat/skills.ts:515-529`). A skill in a restricted folder is listed and used only for people who can
read it; another person's personal skills never are (`:519`; `docs/security-and-permissions.md:9`). A skill gives no
extra access: whatever it tells the AI to do goes through the same tools and checks.

**Sub-agents.** A sub-agent's calls use the turn's one tool connection, so they run as the same person with the same
checks and audit rows (`server/src/chat/subagents.ts:1-8`). The two definitions are the only sub-agents
(`CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS`), there are no grandchildren, and at most 4 run at once
(`server/src/engine/claude.ts:27-36`). Asking the person, memories, schedules, the browser and deleting files stay with
the main AI (`server/src/chat/subagents.ts:19-30`, `:66-73`).

## 5. OS sandbox on Linux

The per-turn command line is `setsid bwrap ... -- /.sbx/mycel-sandbox exec --landlock ... -- <engine>`
(`native/cmd/mycel-launcher/sandbox_linux.go:1-16`).

**bubblewrap** (`buildBwrapArgs`, `sandbox_linux.go:297-386`): new user, pid, ipc, uts and cgroup namespaces, no
nested user namespaces, all capabilities dropped (`:309-314`); an empty root, remounted read-only, with only
`/usr/lib`, the loader cache, a two-line `/etc/passwd` and `/etc/group`, `hosts`, `nsswitch.conf`, the CA bundle and
zoneinfo (`:321-344`), `/proc`, `/dev`, a 64 MB `/dev/shm`, the engine's own folder, the bridge, the sandbox helper and
the tools socket read-only (`:344-350`), and exactly one writable folder: this chat's (`:351`). There is no `/usr/bin`
and no other chat, no team folder, no database. The files every turn trusts must be root-owned and not writable by
anyone else (`:130-144`).

**Landlock** restricts execution only: the engine folder, the bridge and the dynamic loader. The engine can write an
ELF into its chat folder, and bind mounts are never noexec, so this closes that. On ABI 6 (Linux 6.12+) it also scopes
abstract unix sockets and signals to the turn. Reads and writes stay governed by what bwrap mounts
(`native/internal/landlock/landlock.go:3-11`).

**seccomp** is a default-allow filter with a deny list that returns an errno: new namespaces, mounts, ptrace and
cross-process memory, io_uring, bpf, perf, userfaultfd, the kernel keyring (shared per uid, so a channel between
turns), TIOCSTI, socket families other than unix, inet and netlink-route, and listening sockets
(`native/internal/seccomp/bpf.go:1-6`). The launcher refuses to start without seccomp support
(`sandbox_linux.go:172-174`).

**nftables** (`native/cmd/mycel-ctl/firewall.go:102-115`): every packet from the engine uid jumps to `engine_out`,
which accepts only loopback TCP to the model proxy port and rejects everything else. Each turn also gets its own network
namespace with only the proxy forwarded (`native/cmd/mycel-sandbox/main_linux.go:20-21`). A turn is refused when the
firewall status is missing, stale or not live (`sandbox_linux.go:13-16`). Web search runs on the provider's side
through the model request; Codex search is held to cached results (`server/src/engine/codex.ts:192-199`).

**cgroups**: each turn gets its own cgroup with the plan's memory limit and `oom.group`, checked by the attack suite
(`tests/linux/driver.ts:61-62`, `:145`).

**Evidence.** The CI job "Linux attack suite (T1, bwrap + nftables + cgroups in Docker)" (`.github/workflows/ci.yml:659-689`)
runs on amd64 and arm64. `tests/linux/attack.sh` runs inside a turn as the engine account and assumes the engine is
compromised: it tries the team folder, the database, the server's `/proc` entries, other turns' `.turn` folders and
environments, a stolen token, the server's private socket, and leaves an escapee process. `tests/linux/driver.ts`
checks the results, among them: another person's file is denied (`:90-91`), only this chat is visible (`:114`), the
root is read-only (`:115`), the server API port, other loopback services, DNS and host abstract sockets are blocked
(`:92-111`), no canary is reachable (`:171`), no token appears in other processes' environ or cmdline (`:174`), escapees
are reaped (`:184`), the upstream gets the real key and the engine never does (`:249-267`), and turns are refused when
the firewall is flushed (`:121-139`). A separate issue stays open while the suite is red on `dev`
(`.github/workflows/t1-alert.yml`).

**`box_shell` (skills and code).** The engine itself never runs commands. When a team turns on the dev environment,
the AI gets a `box_shell` MCP tool: the command goes engine → our tool → server → srt (Anthropic's sandbox-runtime,
pinned 0.0.81) on the server, and the engine and model token never enter the run (`server/src/devenv/tool.ts:1-5`;
`server/src/devenv/srt/config.ts:13`). On Linux srt uses bubblewrap. What a run can touch
(`server/src/devenv/srt/access.ts:1-40`, `server/src/devenv/srt/config.ts:281-324`):

- The whole base folder (database, secrets, config) and host secrets are denied; only the team folders the person may
  read now are bound back, built from the same `RuleSet` (`access.ts:1-13`). `users/` and `.system/` are hidden; the
  person's own folder comes back.
- Only the starting project folder and the person's own folder are writable; skill folders never are
  (`access.ts:20-29`). In a project run, other folders stay readable only if everyone who sees the project can read
  them, so a command cannot copy a private file into a folder more people see (`access.ts:30-36`).
- Network goes through srt's proxy to an allowlist: npm, PyPI and GitHub by default (`shared/src/dev-env-domains.ts:6-13`),
  plus team and person additions. Private, link-local, loopback and metadata ranges are always denied, also with a
  person's "Full internet" switch (`config.ts:213-217`, `:310-320`).
- Each run is a systemd unit with memory, CPU, task and runtime limits, `NoNewPrivileges` and an empty capability set
  (`scripts/dev-env/srt/devenv-run.service.in:23-45`).

Note that the run unit's user is the server account (`devenv-run.service.in:15-16`), not the engine account. The
isolation of `box_shell` from the database and other people's folders comes from srt's mount lists, not from a uid
boundary. srt's own attack suite runs in the same CI job (`.github/workflows/ci.yml:703-707`).

## 6. Shared and project chats

A shared chat looks like one conversation, but **each person has their own engine session in it**
(`docs/decisions/20261123-shared-chat-own-session.md`; `server/src/chat/turn.ts:1286-1317`). A turn resumes the
asker's own newest session, and what others wrote since comes with the message, filtered to what this person may see.
Another person's session is never resumed, because it holds their tool calls and results. Every answer runs with the
asker's access, whoever started the chat.

The checks that guard the conversation itself:

- **Read card.** Before a call reads from a place that some of the people who see the chat cannot read, the asker
  gets a card naming the places and how many cannot see them. A yes means the result stays in the chat for everyone who
  sees it, later members included. A no, a timeout or a scheduled run is a refusal (`server/src/chat/turn.ts:4928-4944`;
  wired in `server/src/chat/tools.ts:862-864`). Sub-agents' calls go through it too.
- **Hidden sub-folders.** In a shared project chat, project sub-folders not everyone in it may open do not exist for
  any call in it (`server/src/policy/access.ts:116-126`, `server/src/policy/authorize.ts:46-54`).
- **Per-answer records.** Each answer records what it read and who saw the chat then
  (`server/src/chat/shared-answers.ts:1-36`). An answer built on a connected service's result stays hidden from
  people who join later and may not use that connection. The engine never gets answers hidden from the asker
  (`server/src/chat/turn.ts:1272-1284`).
- **Wider-sharing card.** Before the AI saves somewhere that more people can open what the chat read (its tracked
  sources), the server asks the person, not the AI (`server/src/chat/turn.ts:5556-5600`). People added to a project
  get a list of earlier answers they will start seeing that used places they cannot open (`server/src/chat/widening.ts:1-11`).
- **Session resets.** A person who loses access to a file loses their sessions that hold it
  (`server/src/team-files/service.ts:488`, `:648`); a branch with an attachment the person can no longer open starts
  fresh (`server/src/chat/turn.ts:1324-1340`).

What the context can still carry: whatever the asker's own session read is in that session, and whatever an answer
said is in the chat. The checks decide what may be read and saved where; they do not filter what the model writes in
its answer. After a yes on a read card, the content is part of the chat for everyone who sees it. Removing someone's
access later does not remove answers they already saw.

## 7. Prompt injection

Treat everything the model reads (files, web pages, room messages, connector results, transcripts) as possibly
hostile. Trina does not try to detect injections. What it bounds is the blast radius.

**What an injection cannot do:** gain anyone else's access. It can only make the engine call Trina tools, and every
call runs as the asker through `authorize()` (sections 3 and 4). It cannot run a shell in the engine (section 2), and on
Linux code it somehow ran would still be in the sandbox (section 5). It cannot read the AI credential (section 1).

**What it can do:** anything the asker's AI may do. It can read, change or save what the asker may read or write,
within the cards that ask the person first (wider-sharing saves, deletes, room posts, skill changes, payments in the
browser). It can try to send data out:

- Web pages: the server checks each address. Addresses the AI wrote itself ask the first time per site; private,
  local and metadata addresses never open; a link that matches what the AI sent to a tool earlier always asks
  (`docs/security-and-permissions.md:23`). Links the AI picks can still leak a little (about 170 bytes per chat by the
  doc's estimate).
- With a person's **Allow all websites** switch on, "a hidden instruction in a document, page or room message can make
  the AI send anything it can read to any site" (`docs/security-and-permissions.md:25`). Only obvious tokens in
  addresses are caught.
- `box_shell` can reach its allowed hosts, and each is a possible channel for what the run can read.

**Secrets.** Secrets the person types for a site are replaced with `[hidden key]` in the answer, steps, records and
logs, and key-like text in what the browser reads is hidden before it reaches the model
(`docs/decisions/20261130-browser-like-claude.md:43-53`; `docs/security-and-permissions.md:27`). The person's stored
connection keys are hidden in tool arguments before anything is saved or sent
(`server/src/integrations/connections/hide-args.ts:1-11`). The general pattern matcher catches common formats (JWTs,
`sk-`, GitHub and AWS prefixes, `password=` style fields; `server/src/secret-scrub.ts:7-14`); a secret in an
unusual format is not caught.

## 8. Honest limits

From `docs/security-and-permissions.md` and the README's "What we don't promise" (`README.md:158-163`):

- **Server operators can read everything.** Root, disk and backup access sees all stored files and chats, including
  Trina's operators on hosted servers (`docs/security-and-permissions.md:11`). Prompts and the file content a request
  needs go to the AI provider you connect.
- **Office Mac and dev mode have no account isolation.** The office Mac runs the engine as the logged-in user, with the
  same tool lockdown, the macOS Seatbelt profile and the permission function (`server/src/office/cli.ts:1-3`,
  `scripts/macos/engine.sb`), but no separate account and no Linux sandbox. The gate's uid check there compares with the
  server's own uid (`server/src/config.ts:105`). Development mode is not production isolation
  (`docs/security-and-permissions.md:39`).
- **Removing access does not erase earlier answers.** Quotes already in answers stay. The wider-sharing check covers
  saves of tracked restricted context; it is not data-loss prevention (`docs/security-and-permissions.md:37`).
- **No certification.** No security certification or zero-leak guarantee is claimed.

Report security problems privately: [SECURITY.md](../SECURITY.md). More detail: [Security and
permissions](security-and-permissions.md), [Permission model (Korean)](PERMISSIONS.md).
