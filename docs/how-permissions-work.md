# How one server keeps everyone's AI apart

Claude Code and Codex are single-user CLIs with a shell. Trina AX runs them for a whole team on one server. This page
explains how that works and where the trust boundary is. It is written for
engineers who want to check the claims: every code reference links to the exact lines at commit
[`72df64f762`](https://github.com/trina-app/trina-ax/tree/72df64f7629d545c3c8144175d413637ba873854) of `dev`, the Codex
tool-name check at [`1bfab9d652`](https://github.com/trina-app/trina-ax/tree/1bfab9d65252f673c359d7f04096678f502f33e3).

## TL;DR

1. Every answer starts its own engine process (Claude Code or Codex) for one person. On Linux it runs as a dedicated
   engine account inside bubblewrap, Landlock, seccomp, nftables and a cgroup, and sees only its own chat folder.
2. The engine's own shell and file tools are off, by flags and settings. The model proxy checks every model request
   again, from Claude Code and Codex alike: a tool name outside the turn's set refuses the request and stops the answer.
3. Each answer gets a random turn token the model never sees. The MCP socket resolves every tool call to the person who
   asked, from the token plus the kernel's peer credentials. No tool takes "who" as an argument.
4. One function decides every file access through Trina's tools: folders, groups, projects, personal folders.
   `box_shell` access comes from srt mounts, not from that function.
5. Prompt injection can make the AI misuse the asker's own access. Through Trina's tools it cannot reach another
   person's.

<picture><source media="(prefers-color-scheme: dark)" srcset="images/how-permissions-work/how-permissions-work-dark.png"><img src="images/how-permissions-work/how-permissions-work-light.png" width="100%" alt="Several people use one Trina server. Each answer runs its own engine process (Claude Code or Codex, built-in tools off) inside a Linux sandbox as the engine account. A turn token, read once by the bridge and never shown to the model, goes with every tool call to the MCP socket, which runs the call as the person who asked; one permission check decides each request against the team drive. A box_shell command goes through the same socket to an srt sandbox with the person's folders mounted. The engine's model requests go to the model proxy, which checks the token and tools and adds the real key before they reach the AI provider outside the server."></picture>

## Where the trust boundary is

The engine and everything the model writes are untrusted. The trusted side is the Trina server process (its own OS
account on Linux), the launcher, gate and sandbox helper, and the model proxy. The boundary is the tool socket: the
engine can ask, the server decides. On Linux the OS enforces it too: the team folder, database, config and secrets
belong to the server account with mode 0700 [`scripts/install-linux.sh:1047-1050`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/scripts/install-linux.sh#L1047-L1050), and the engine runs as a different
account [`scripts/install-linux.sh:918-924`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/scripts/install-linux.sh#L918-L924); the installer refuses the same name for both [`scripts/install-linux.sh:185`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/scripts/install-linux.sh#L185).

## Threat model

| Attacker | What they could try | What stops it | Evidence |
| --- | --- | --- | --- |
| A prompt injection in a file, page or message the AI reads | Read another person's files with a Trina tool | Every call runs as the asker and goes through the one permission check | [`server/src/mcp/socket.ts:112-116`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/mcp/socket.ts#L112-L116), [`server/src/policy/authorize.ts:57-69`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/authorize.ts#L57-L69) |
| Same | Use Bash, Read or a shell to bypass the tools | Built-ins off by flags and settings; the model proxy refuses Claude and Codex requests with tool names outside the turn's set | [`server/src/engine/claude.ts:259-272`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L259-L272), [`server/src/engine/codex.ts:16-20`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L16-L20), [`server/src/engine/codex.ts:57-65`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L57-L65), [`server/src/proxy/model-proxy.ts:155-177`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/proxy/model-proxy.ts#L155-L177), [`server/src/proxy/codex-path.ts:81-95`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/proxy/codex-path.ts#L81-L95), [`server/src/proxy/codex-path.ts:130-156`](https://github.com/trina-app/trina-ax/blob/1bfab9d65252f673c359d7f04096678f502f33e3/server/src/proxy/codex-path.ts#L130-L156) |
| Same | Claim to be someone else in a tool call | No tool takes an identity; the person comes from the turn token | [`server/src/turns.ts:146-157`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/turns.ts#L146-L157) |
| Code running in a compromised engine (Linux) | Read the team folder, database, other chats | bwrap shows only this chat folder; the files belong to another account | [`native/cmd/mycel-launcher/sandbox_linux.go:297-386`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L297-L386); probes P-team, P-db, P-agent-root [`tests/linux/driver.ts:112-114`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L112-L114) |
| Same | Use a stolen turn token | Token is checked against the engine uid and the turn's process session | [`server/src/turns.ts:151-155`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/turns.ts#L151-L155); probe P-stolen-same [`tests/linux/driver.ts:117`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L117) |
| Same | Reach the network, the server API or cloud metadata | nftables lets the engine uid reach only `127.0.0.1:<proxy port>`; each turn has its own network namespace | [`native/cmd/mycel-ctl/firewall.go:112-125`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-ctl/firewall.go#L112-L125); probes P-net-* [`tests/linux/driver.ts:92-99`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L92-L99) |
| Same | Read the real AI credential | The engine gets a per-turn proxy token (fd 3 for Claude Code, a placeholder `auth.json` for Codex); the proxy adds the real key | [`native/cmd/mycel-launcher/main.go:20-25`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/main.go#L20-L25), [`server/src/engine/codex.ts:27-30`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L27-L30), [`tests/linux/driver.ts:249-267`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L249-L267) |
| A team member | Read a restricted folder through their AI | Same check as the app's file API; the AI has no access of its own | [`server/src/policy/authorize.ts:39-107`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/authorize.ts#L39-L107) |

## 1. Process model

**One engine process per answer, not per person and not a daemon.** The chat runtime registers a turn for the asking
person and chat [`server/src/chat/turn.ts:1926`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L1926), then builds a launch request [`server/src/engine/claude.ts:233-332`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L233-L332),
[`server/src/engine/codex.ts:218-248`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L218-L248). The server cannot start processes as another account, so it hands the request
to `mycel-launcher`, which runs as the engine account and starts the engine with `setsid`, so the engine's pid is its
process group and session id [`native/cmd/mycel-launcher/main.go:1-8`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/main.go#L1-L8). When the turn ends the group is killed and the
token revoked [`server/src/turns.ts:127-144`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/turns.ts#L127-L144).

**OS account.** With `--dedicated-account` the launcher refuses to run as root, as the server's uid, or as a uid that
looks like a person [`native/cmd/mycel-launcher/main.go:66-78`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/main.go#L66-L78).

**Working folder, HOME, env.** Each chat has a folder directly under the agent root, named by the chat id
[`server/src/chat/turn.ts:1936`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L1936). The launcher refuses anything else, including hidden names and the Codex login folder
[`native/cmd/mycel-launcher/main.go:690-707`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/main.go#L690-L707), and works below it through an open root handle so planted links are not
followed [`native/cmd/mycel-launcher/main.go:708-714`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/main.go#L708-L714). In managed mode a Claude turn gets:

```ts
// server/src/engine/claude.ts:287, 306-308
const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp, ...CLAUDE_LOCK_ENV, ... }
env.HOME = path.join(i.chatDir, '.home')
env.CLAUDE_CONFIG_DIR = path.join(i.chatDir, '.claude')
env.ANTHROPIC_BASE_URL = conf.modelProxy!.baseUrl
```

`CLAUDE_LOCK_ENV` turns off file mentions, attachments, CLAUDE.md, bundled skills, background tasks, git context and
auto memory, and limits sub-agents [`server/src/engine/claude.ts:16-39`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L16-L39). `--setting-sources ''` and a fixed
`--settings` (hooks off, every built-in plugin off) mean no user or project settings load
[`server/src/engine/claude.ts:64-67`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L64-L67), [`server/src/engine/claude.ts:265-266`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L265-L266). Codex gets an empty `HOME` and a
`CODEX_HOME` in the chat folder [`server/src/engine/codex.ts:103-109`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L103-L109), [`server/src/engine/codex.ts:235-236`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L235-L236), and the
Linux sandbox binds empty read-only files over every CODEX_HOME file that could change its behaviour
[`native/cmd/mycel-launcher/sandbox_linux.go:290-294`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L290-L294), [`native/cmd/mycel-launcher/sandbox_linux.go:362-369`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L362-L369).

No argv or environment names the chat folder, because any process of the same account can read another's
[`native/cmd/mycel-launcher/main.go:13-18`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/main.go#L13-L18).

**Credentials.** The engine never holds the real Anthropic or OpenAI credential. It gets a per-turn proxy token on an
inherited pipe (fd 3), never in argv or env [`native/cmd/mycel-launcher/main.go:20-25`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/main.go#L20-L25),
[`server/src/engine/claude.ts:303-305`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L303-L305). Codex gets a placeholder `auth.json` with the same kind of token
[`server/src/engine/codex.ts:27-30`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L27-L30). The model proxy checks the token, the TCP peer's process session and the budgets,
then puts the real credential on the request [`server/src/proxy/model-proxy.ts:2-8`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/proxy/model-proxy.ts#L2-L8).

**Sessions and resume.** Claude Code's session transcript is not left in the chat folder between turns. The server
keeps it in its own data folder [`server/src/chat/runtime.ts:1322`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/runtime.ts#L1322); the launcher restores it before the turn and
collects and removes it after [`server/src/engine/claude.ts:329-330`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L329-L330). Which session a turn resumes:

- **A private chat** resumes the chat's session only when it ends exactly where the new message continues (same
  branch), and in a chat that others wrote in, only a session this person's own turn wrote
  [`server/src/chat/turn.ts:1387-1391`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L1387-L1391).
- **A shared chat** resumes the asker's own newest session in that chat, with what others wrote since in a
  `<since_your_last_answer>` block (section 6) [`server/src/chat/turn.ts:1355-1386`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L1355-L1386).
- Either way, if the branch holds a file the person can no longer open, the session is dropped and the turn starts
  from the database history, where that file is blanked [`server/src/chat/turn.ts:1393-1409`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L1393-L1409). Codex and the API engine
  always start fresh [`server/src/chat/turn.ts:1366`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L1366).

## 2. Built-in tools are off

Claude Code gets three layers.

1. `--tools` names only WebSearch, plus Agent and ToolSearch when the turn offers them
   [`server/src/engine/claude.ts:261`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L261).
2. `--disallowedTools` denies every other built-in by name, `CLAUDE_BUILTIN_DENIED`
   [`server/src/engine/claude.ts:49-53`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L49-L53), with `--restricted`, `--disable-slash-commands`, `--permission-mode dontAsk`
   and `--strict-mcp-config` [`server/src/engine/claude.ts:264-272`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L264-L272). The comment explains why the deny list exists and
   why it must include Glob and Grep:

   ```ts
   // server/src/engine/claude.ts:41-45
   // A deny rule holds in every permission mode and in every sub-agent; it is the second layer under the
   // tool list, for whatever a Claude Code change, a definition's `tools` (Glob / Grep come back to a child that lists
   // them and not Bash) or a fork would bring back. Glob and Grep must be here with Bash: denying Bash alone makes them
   // default tools again.
   ```

   So "deny Bash" alone was not enough: with Bash denied, Claude Code makes Glob and Grep default tools again, and a
   sub-agent definition that lists them would get them back. A fork would get the main session's whole tool set, so
   `Agent(fork)` is denied and forks are off [`server/src/engine/claude.ts:33`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L33).
3. The model proxy checks the tool list of every Claude model request, from the main AI and every sub-agent, by exact
   name, and refuses one that carries a tool outside the turn's set [`server/src/proxy/model-proxy.ts:126-177`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/proxy/model-proxy.ts#L126-L177),
   [`server/src/proxy/model-proxy.ts:415-421`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/proxy/model-proxy.ts#L415-L421). This catches what the flags would miss: a sub-agent's tool list is
   decided inside Claude Code and is visible nowhere else.

Built-in plugins load even with `--setting-sources ''`, so every known one is switched off by name, plus whatever the
installed binary lists itself; a plugin that still loads stops the turn [`server/src/engine/claude.ts:54-63`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L54-L63),
[`server/src/engine/claude.ts:213-231`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L213-L231).

**Codex.** The header of `codex.ts` records what was found while locking it down:

```ts
// server/src/engine/codex.ts:4-7
//  - `--disable <feature>` did not remove tools in exec mode; `-c features.<name>=false` did
//  - the server-side model catalog sets tool_mode "code_mode_only" + shell_type "unified_exec", which gives the
//    model an exec tool regardless of features (it ran `id` and read a file outside the team folder) -> we pass
//    a local catalog (model_catalog_json) with shell_type "disabled", node_repl disabled, no experimental tools.
```

So Codex gets `-c features.<name>=false` for every entry of `CODEX_DISABLED_FEATURES` (shell, unified exec, code mode,
multi-agent, browser, computer use, hooks, plugins, memories and more) [`server/src/engine/codex.ts:16-20`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L16-L20),
[`server/src/engine/codex.ts:203`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L203), `-s read-only`, `approval_policy="never"`, `--ignore-user-config` and
`--ignore-rules` [`server/src/engine/codex.ts:182-188`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L182-L188), and a locked model catalog where every model has
`shell_type: "disabled"`, `tool_mode: "direct"` and no patch tool [`server/src/engine/codex.ts:67-76`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L67-L76). A catalog that
is not locked that way is refused [`server/src/engine/codex.ts:57-65`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L57-L65). Only our MCP tools are enabled
[`server/src/engine/codex.ts:204-210`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/codex.ts#L204-L210).

The model proxy's Codex path checks tool **types** first: a request whose tools include a type outside an allowed set
is refused, and web search is held to cached results [`server/src/proxy/codex-path.ts:81-95`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/proxy/codex-path.ts#L81-L95). Then it
checks **names**, as the Claude path does: only the turn's own tools in the `mcp__team` namespace, Codex's inert
built-ins (MCP resource reads and a question to the person) and, on a turn with web search, its search tools. Any
other name or namespace refuses the request and stops the answer
[`server/src/proxy/codex-path.ts:98-156`](https://github.com/trina-app/trina-ax/blob/1bfab9d65252f673c359d7f04096678f502f33e3/server/src/proxy/codex-path.ts#L98-L156), [`server/src/proxy/codex-path.ts:304-310`](https://github.com/trina-app/trina-ax/blob/1bfab9d65252f673c359d7f04096678f502f33e3/server/src/proxy/codex-path.ts#L304-L310). So Codex is
locked down three ways too: the feature flags, the locked catalog and the proxy.

## 3. Identity binding

**The token.** When a turn is created the server makes 32 random bytes and keeps only their SHA-256
[`server/src/turns.ts:94-98`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/turns.ts#L94-L98). The launcher writes the token to `<chat>/.turn/token` (0600) and clears its own copy
[`native/cmd/mycel-launcher/main.go:750-753`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/main.go#L750-L753). The engine starts `mycel-bridge` as its MCP server. The bridge reads the
token, deletes the file and sends it as the first line on the tools socket [`native/cmd/mycel-bridge/main.go:33-45`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-bridge/main.go#L33-L45):

```go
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
[`native/cmd/mycel-gate/main.go:1-5`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-gate/main.go#L1-L5), [`native/cmd/mycel-gate/main.go:66-80`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-gate/main.go#L66-L80). The server accepts a connection only with
that secret [`server/src/mcp/socket.ts:104-109`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/mcp/socket.ts#L104-L109) and then checks the token [`server/src/turns.ts:146-157`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/turns.ts#L146-L157):

```ts
const t = this.byHash.get(h(token))
if (!t || t.revoked) return 'unknown or expired token'
if (peer.uid !== this.agentUid) return `peer uid ${peer.uid} is not the engine account`
...
if (peer.sid !== t.pgid) return `peer process ${peer.pid} is not part of this turn's engine (session ...)`
```

On success the connection's handler is built for the turn's person [`server/src/mcp/socket.ts:112-116`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/mcp/socket.ts#L112-L116). Every later
message on that connection runs as that person. Each call loads the person again, so a disabled account or shrunk
access applies from the next call [`server/src/mcp/protocol.ts:65-72`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/mcp/protocol.ts#L65-L72). A result that carries file content checks access
once more just before it is sent [`server/src/mcp/socket.ts:128`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/mcp/socket.ts#L128).

**Forging identity.** No tool input has a user field; the person is fixed by the connection. A model that writes "I
am the admin" in an argument changes nothing. A token used from a process outside the turn's session fails the
session check, and one used after the turn ends is unknown. CI checks that a token stolen from another turn is refused
(probe P-stolen-same) [`tests/linux/driver.ts:117`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L117).

**Another path.** A tool call naming a path the person cannot read gets `not found or no access`, the same text as a
missing path, so the AI cannot probe for hidden folders [`server/src/policy/authorize.ts:77-84`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/authorize.ts#L77-L84); test:
[`tests/unit/policy.test.ts:59`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/unit/policy.test.ts#L59).

## 4. The single permission check

One function, `authorize()`, decides every file access through Trina's tools and the app's file API
[`server/src/policy/authorize.ts:39-107`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/authorize.ts#L39-L107). It decides on the resolved on-disk names, using `RuleSet.access()`
[`server/src/policy/access.ts:356`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L356), whose one resolution function is `decide()` [`server/src/policy/access.ts:394-462`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L394-L462):

- `.system/` and server temp names: nobody [`server/src/policy/access.ts:395-398`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L395-L398).
- `users/<id>/`: write for that person, nothing for anyone else, owner and admins included
  [`server/src/policy/access.ts:399-406`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L399-L406).
- Guests: only their one project [`server/src/policy/access.ts:414-422`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L414-L422), and never write a project's `skills/`
  [`server/src/policy/access.ts:458-460`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L458-L460).
- Owner and admins: write outside `projects/<name>/`. Inside a project they are judged as a member and need the
  project folder itself first, so nobody reads part of a project without being in its members
  [`server/src/policy/access.ts:423-433`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L423-L433).
- Everyone else: the rules from the path up to the nearest limited folder add up; the widest wins; no rule means no
  access [`server/src/policy/access.ts:440-457`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L440-L457).

`box_shell` is the exception: its file access comes from the srt mount lists built from the same rules (section 5),
not from `authorize()`.

**Path handling.**

- Input must be a relative string. Absolute paths, `~`, drive letters, URLs, backslashes, NUL and `..` are refused
  [`server/src/policy/resolve.ts:9-26`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/resolve.ts#L9-L26).
- Names with control, invisible or bidi characters, look-alike slashes, Windows-reserved names, 8.3 short names or
  fullwidth look-alikes are refused [`server/src/policy/names.ts:24-42`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/names.ts#L24-L42).
- Each segment is matched to the entry that exists on disk: exact first, then the same name in NFC, then (on a
  case-insensitive volume) case-folded. Two candidates are refused as ambiguous. Every step is `lstat`ed and a
  symbolic link anywhere refuses the path [`server/src/policy/resolve.ts:47-77`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/resolve.ts#L47-L77).
- After the walk, `realpath` must equal the root plus the names found [`server/src/policy/resolve.ts:80-85`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/resolve.ts#L80-L85).
- Creating a name that differs from an existing sibling only by case, Unicode form or width is refused
  [`server/src/policy/authorize.ts:95-101`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/authorize.ts#L95-L101).
- Writes (save, replace, upload, new folder, move, copy, trash, recursive delete) do not resolve the path again. They
  walk from the team root one name at a time with `O_NOFOLLOW|O_DIRECTORY`, keep the last folder open and change names
  inside it only (`openat`, `mkdirat`, `renameat`, `unlinkat`); the open folder must still be at its checked path before
  and after the change. A person's own dev environment run that swaps a folder for a link mid-write gets "path changed
  while writing" (the held-folder section of [`server/src/policy/pinned.ts`](../server/src/policy/pinned.ts), the one
  helper for team paths),
  [decision](decisions/20261202-store-race-free-writes.md).

Tests: [`tests/unit/policy.test.ts:45-90`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/unit/policy.test.ts#L45-L90) (symlinks, case, look-alikes, same message for denied and missing).

**Skills.** A skill is a file the AI follows as instructions, and is read through `authorize()` for the asking
person [`server/src/chat/skills.ts:516-530`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/skills.ts#L516-L530). A skill in a restricted folder is listed and used only for people who can
read it; another person's personal skills never are [`server/src/chat/skills.ts:520`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/skills.ts#L520),
[`docs/security-and-permissions.md:9`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/docs/security-and-permissions.md#L9). A skill gives no extra access: whatever it tells the AI to do goes through the
same tools and checks.

**Sub-agents.** A sub-agent's calls use the turn's one tool connection, so they run as the same person with the same
checks and audit rows [`server/src/chat/subagents.ts:1-8`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/subagents.ts#L1-L8). The two definitions are the only sub-agents, there are no
grandchildren, and at most 4 run at once [`server/src/engine/claude.ts:27-36`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/engine/claude.ts#L27-L36). Asking the person, memories, schedules,
the browser and deleting files stay with the main AI [`server/src/chat/subagents.ts:23-30`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/subagents.ts#L23-L30).

## 5. OS sandbox on Linux

The per-turn command line is `setsid bwrap ... -- /.sbx/mycel-sandbox exec --landlock ... -- <engine>`
[`native/cmd/mycel-launcher/sandbox_linux.go:1-16`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L1-L16).

**bubblewrap** [`native/cmd/mycel-launcher/sandbox_linux.go:297-386`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L297-L386): new user, pid, ipc, uts and cgroup namespaces,
no nested user namespaces, `--cap-drop ALL` [`native/cmd/mycel-launcher/sandbox_linux.go:309-314`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L309-L314). When a proxy port is
set (production), bwrap then adds back `CAP_SYS_ADMIN` and `CAP_NET_ADMIN` inside the turn's user namespace, so the
helper can create the turn's own network namespace and loopback [`native/cmd/mycel-launcher/sandbox_linux.go:315-319`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L315-L319).
The helper drops every capability on every thread before Landlock, seccomp and the engine
[`native/cmd/mycel-sandbox/netns_linux.go:16`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-sandbox/netns_linux.go#L16), [`native/cmd/mycel-sandbox/netns_linux.go:131`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-sandbox/netns_linux.go#L131),
[`native/cmd/mycel-sandbox/netns_linux.go:153-156`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-sandbox/netns_linux.go#L153-L156). The root is empty and remounted read-only, with only `/usr/lib`, the
loader cache, a two-line `/etc/passwd` and `/etc/group`, `hosts`, `nsswitch.conf`, the CA bundle and zoneinfo
[`native/cmd/mycel-launcher/sandbox_linux.go:321-344`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L321-L344), `/proc`, `/dev`, a 64 MB `/dev/shm`, the engine's own folder,
the bridge, the helper and the tools socket read-only, and exactly one writable folder: this chat's
[`native/cmd/mycel-launcher/sandbox_linux.go:344-351`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L344-L351). There is no `/usr/bin`, no other chat, no team folder and no
database. The files every turn trusts must be root-owned and not writable by anyone else
[`native/cmd/mycel-launcher/sandbox_linux.go:130-144`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L130-L144).

**Landlock** limits what the engine may execute to the engine folder, the bridge and the dynamic loader, so an ELF
the engine writes into its chat folder cannot run. On ABI 6 (Linux 6.12+) it also scopes abstract unix sockets and
signals to the turn [`native/internal/landlock/landlock.go:3-11`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/internal/landlock/landlock.go#L3-L11).

**seccomp** is a default-allow filter with a deny list that returns an errno: new namespaces, mounts, ptrace and
cross-process memory, io_uring, bpf, perf, userfaultfd, the kernel keyring (shared per uid, so a channel between
turns), TIOCSTI, socket families other than unix, inet and netlink-route, and listening sockets
[`native/internal/seccomp/bpf.go:1-6`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/internal/seccomp/bpf.go#L1-L6). The launcher refuses to start without seccomp
[`native/cmd/mycel-launcher/sandbox_linux.go:172-174`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L172-L174).

**nftables**: every packet from the engine uid jumps to `engine_out`, which accepts only loopback TCP to the model
proxy port and rejects everything else [`native/cmd/mycel-ctl/firewall.go:112-125`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-ctl/firewall.go#L112-L125). Each turn also gets its own network
namespace with only the proxy forwarded [`native/cmd/mycel-sandbox/main_linux.go:20-21`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-sandbox/main_linux.go#L20-L21). A turn is refused when the
firewall status is missing, stale or not live [`native/cmd/mycel-launcher/sandbox_linux.go:13-16`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/native/cmd/mycel-launcher/sandbox_linux.go#L13-L16).

**cgroups**: each turn gets its own cgroup with the plan's memory limit and `memory.oom.group`
[`tests/linux/driver.ts:61-62`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L61-L62).

**What CI shows.** The job "Linux attack suite (T1, bwrap + nftables + cgroups in Docker)"
runs on amd64 and arm64 [`.github/workflows/ci.yml:664-714`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/.github/workflows/ci.yml#L664-L714):

- It runs a **fake engine** (a stand-in program that makes the tool calls and probes the driver gives it, not Claude
  Code or Codex) in **privileged Docker**, with the launcher at **`--landlock best-effort`**
  [`tests/linux/entrypoint.sh:104`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/entrypoint.sh#L104), [`tests/linux/entrypoint.sh:117`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/entrypoint.sh#L117).
- A red run blocks the release: the release's `test` job is this whole CI workflow on the tagged commit, and
  `publish` needs it to succeed [`.github/workflows/release.yml:247-254`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/.github/workflows/release.yml#L247-L254),
  [`.github/workflows/release.yml:543-549`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/.github/workflows/release.yml#L543-L549) (an `office_only` re-run, which ships no server build, skips it).
- What it checks, from inside a turn as the engine account [`tests/linux/driver.ts:63-118`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L63-L118): another person's file is
  refused through the tool (`alice tool call for bob file denied`); the model proxy port is reachable (P-net-proxy)
  while the server API port, another loopback service, `::1`, the metadata address, the internet and DNS are not
  (P-net-api, P-net-peer, P-net-v6, P-net-metadata, P-net-internet, P-net-dns); no host abstract unix socket accepts the
  turn (P-unix-abstract, P-unix-all); the team folder, database, Codex login, `/tmp` and `/sys` are not present (P-team,
  P-db, P-codex-auth, P-tmp, P-sys); only this chat is visible under the agent root (P-agent-root); the root is
  read-only (P-write-root); `/etc/passwd` is the two-line copy (P-etc); a token stolen from another turn is refused
  (P-stolen-same). Then turns are refused with the firewall status missing or the ruleset flushed, turn cgroups are
  removed afterwards, and the launcher reports bwrap, seccomp, a delegated cgroup and a private network namespace
  [`tests/linux/driver.ts:119-152`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L119-L152). Managed Claude and Codex turns under the sandbox show that the upstream gets the
  real key through the proxy and the engine never sees it [`tests/linux/driver.ts:243-267`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/tests/linux/driver.ts#L243-L267).

**`box_shell` (skills and code).** The engine itself never runs commands. When a team turns on the dev environment,
the AI gets a `box_shell` MCP tool: the command goes engine → our tool → server → srt (Anthropic's sandbox-runtime,
pinned 0.0.81) on the server, and the engine and model token never enter the run [`server/src/devenv/tool.ts:1-5`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/devenv/tool.ts#L1-L5),
[`server/src/devenv/srt/config.ts:13`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/devenv/srt/config.ts#L13). On Linux srt uses bubblewrap. What a run can touch:

- The whole base folder (database, secrets, config) and host secrets are denied; only the team folders the person may
  read now are bound back, built from the same `RuleSet` [`server/src/devenv/srt/access.ts:1-13`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/devenv/srt/access.ts#L1-L13),
  [`server/src/devenv/srt/config.ts:281-324`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/devenv/srt/config.ts#L281-L324). `users/` and `.system/` are hidden; the person's own folder comes back.
- Only the starting project folder and the person's own folder are writable; skill folders never are
  [`server/src/devenv/srt/access.ts:20-31`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/devenv/srt/access.ts#L20-L31). In a project run, other folders stay readable only if everyone who sees the
  project can read them [`server/src/devenv/srt/access.ts:32-37`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/devenv/srt/access.ts#L32-L37).
- Network goes through srt's proxy to an allowlist: npm, PyPI and GitHub by default
  [`shared/src/dev-env-domains.ts:6-13`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/shared/src/dev-env-domains.ts#L6-L13), plus team and person additions. Private, link-local, loopback and metadata
  ranges are always denied, also with a person's "Full internet" switch [`server/src/devenv/srt/config.ts:213-217`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/devenv/srt/config.ts#L213-L217),
  [`server/src/devenv/srt/config.ts:311-320`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/devenv/srt/config.ts#L311-L320).
  When a command is refused hosts on no list, the person gets one card for all of them: "Allow all sites" turns that
  switch on (only while the team's "allow all sites" policy is on, checked at every run), "Allow only these sites"
  allows exactly the hosts listed ([decision](decisions/20261207-devenv-net-one-card.md)).
- Each run runs as its own system account `axrun`, not the server account: outside srt it still cannot read the
  database, secrets, config, the Codex login or `team/.system`. Root gives it the team folder through POSIX ACLs and
  never follows a link while doing so ([decision](decisions/20261202-devenv-run-account.md); attack suite
  `tests/linux/srt-axrun.ts`).
- Each run is a systemd unit with memory, CPU, task and runtime limits, `NoNewPrivileges` and an empty capability set
  [`scripts/dev-env/srt/devenv-run.service.in:36-70`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/scripts/dev-env/srt/devenv-run.service.in#L36-L70).

srt's own attack suite runs in the same CI job [`.github/workflows/ci.yml:728-732`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/.github/workflows/ci.yml#L728-L732).

## 6. Shared and project chats

A shared chat looks like one conversation, but **each person has their own engine session in it**
(`docs/decisions/20261123-shared-chat-own-session.md`; [`server/src/chat/turn.ts:1355-1386`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L1355-L1386)). A turn resumes the
asker's own newest session in the chat, and what others wrote since comes with the message in a
`<since_your_last_answer>` block, filtered to what this person may see. Another person's session is never resumed,
because it holds their tool calls and results. Every answer runs with the asker's access, whoever started the chat.

The checks that guard the conversation itself:

- **Read card.** Before a call reads from a place that some of the people who see the chat cannot read, the asker
  gets a card naming the places and how many cannot see them. A yes means the result stays in the chat for everyone who
  sees it, later members included. A no, a timeout or a scheduled run is a refusal
  [`server/src/chat/turn.ts:5009-5024`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L5009-L5024), wired in [`server/src/chat/tools.ts:888-889`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/tools.ts#L888-L889). Sub-agents' calls go through it
  too.
- **Hidden sub-folders.** In a shared project chat, project sub-folders not everyone in it may open do not exist for
  any call in it [`server/src/policy/access.ts:116-126`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/access.ts#L116-L126), [`server/src/policy/authorize.ts:47-55`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/policy/authorize.ts#L47-L55).
- **Per-answer records.** Each answer records what it read and who saw the chat then
  [`server/src/chat/shared-answers.ts:1-36`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/shared-answers.ts#L1-L36). An answer built on a connected service's result stays hidden from people
  who join later and may not use that connection. The engine never gets answers hidden from the asker
  [`server/src/chat/turn.ts:1342-1353`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L1342-L1353).
- **Wider-sharing card.** Before the AI saves somewhere more people can open what the chat read (its tracked
  sources), the server asks the person, not the AI [`server/src/chat/turn.ts:5653-5696`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/turn.ts#L5653-L5696). People added to a project get
  a list of earlier answers they will start seeing that used places they cannot open
  [`server/src/chat/widening.ts:1-11`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/chat/widening.ts#L1-L11).
- **Session resets.** A person who loses access to a file loses their sessions that hold it
  [`server/src/team-files/service.ts:587`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/team-files/service.ts#L587), [`server/src/team-files/service.ts:744`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/team-files/service.ts#L744).

What the context can still carry: whatever the asker's own session read is in that session, and whatever an answer
said is in the chat. The checks decide what may be read and saved where; they do not filter what the model writes in
its answer. After a yes on a read card, the content is part of the chat for everyone who sees it. Removing someone's
access later does not remove answers they already saw.

## 7. Prompt injection

Treat everything the model reads (files, web pages, room messages, connector results, transcripts) as possibly
hostile. Trina does not try to detect injections. What it bounds is the blast radius.

**What an injection cannot do:** reach another person's access through Trina's tools. It can only make the engine
call Trina tools, and every call runs as the asker through `authorize()` (sections 3 and 4). It cannot run a shell in
the engine (section 2); on Linux, code it somehow ran would still be in the sandbox (section 5). It cannot read the AI
credential (section 1).

**What it can do:** anything the asker's AI may do. It can read, change or save what the asker may read or write,
within the cards that ask the person first (wider-sharing saves, deletes, room posts, skill changes, payments in the
browser). Web pages it opens go through the server's address checks: addresses the AI wrote itself ask the first time
per site, private, local and metadata addresses never open, and a link that matches what the AI sent to a tool
earlier asks unless the person allowed its site or all websites ([`docs/decisions/20261207-loosen-web-gates.md`](decisions/20261207-loosen-web-gates.md)) [`docs/security-and-permissions.md:23`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/docs/security-and-permissions.md#L23).

**Secrets.** Secrets the person types for a site are replaced with `[hidden key]` in the answer, steps, records and
logs; the model reads a page as shown (only the person's stored connection keys hidden), and key-like text stays out
of records and logs ([`docs/decisions/20261207-loosen-web-gates.md`](decisions/20261207-loosen-web-gates.md))
[`docs/decisions/20261130-browser-like-claude.md:43-53`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/docs/decisions/20261130-browser-like-claude.md#L43-L53), [`docs/security-and-permissions.md:27`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/docs/security-and-permissions.md#L27). The person's stored
connection keys are hidden in tool arguments before anything is saved or sent
[`server/src/integrations/connections/hide-args.ts:1-11`](https://github.com/trina-app/trina-ax/blob/72df64f7629d545c3c8144175d413637ba873854/server/src/integrations/connections/hide-args.ts#L1-L11).

## More

Report security problems privately: [SECURITY.md](../SECURITY.md). More detail:
[Security and permissions](security-and-permissions.md), [Permission model (Korean)](PERMISSIONS.md).
