// Paste a command, a config or an install line and Trina connects it
// (docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md D1): the one parser that turns what a person pasted into
// connector items. Pure code with no I/O, so the server, the web Settings box and the desktop app read a paste the same
// way. Nothing here runs anything, and nothing a paste holds is ever passed through a shell: every command line goes
// through splitCommand (../api/local-apps.ts), which refuses what only a shell would read.
//
// What comes out, per item:
//   remote  an MCP server at an address: { url, transport, headers }
//   stdio   a program that speaks MCP on stdin/stdout: { command, args, env, cwd? }
//   cli     a command-line program to install: { manager, packages }
// and each item's `secrets`: every env value, every header value and every argument that is (or follows a flag named
// like) a key, taken out of the command. An empty value or a placeholder (`<YOUR_KEY>`, `your-api-key`, `xxx`,
// `${VAR}`) is a field with no value, which the card asks for. A refusal never holds a value from the paste: only
// fixed words and names that passed a name check.
//
// The grammar, one reader per family (never one per package):
//   - a command line: [env K=V…] [cmd /c] <program> args…   (the program decides the family)
//       claude mcp add [flags] <name> [--] <command|url> [args…]   claude mcp add-json <name> <json>
//       codex mcp add <name> [--env K=V]… (-- <command> [args…] | --url <url> [--bearer-token-env-var V])
//       npm/pnpm/bun/yarn global installs, pip/pipx/uv tool installs, brew install           -> cli
//       a launcher (npx, uvx, node, python, docker run, …) or a program path               -> stdio
//       a bare https address                                                                -> remote
//   - JSON: { mcpServers | servers | mcp_servers | context_servers | mcp.servers: { name: server } }, a bare
//     { name: server } map, or one server object; JSONC comments and trailing commas are read, and a paste that starts
//     at `"mcpServers": {` gets its braces back
//   - Codex TOML: [mcp_servers.<name>] tables (./codex-toml.ts codexServers)
// Hostile input never throws and never hangs: PASTE_MAX_BYTES, PASTE_MAX_ITEMS, every loop consumes input.
import { splitCommand, LocalEnvName, type CommandStyle } from '../api/local-apps'
import { findSecrets } from '../secrets'
import { codexServers, type CodexServer } from './codex-toml'

/** The most text one paste may be. */
export const PASTE_MAX_BYTES = 64 * 1024
/** The most items one paste gives; the rest are refused with 'too-many'. */
export const PASTE_MAX_ITEMS = 20
/** The most refusals one paste lists. */
const MAX_REFUSALS = 40
/** What one stored program may hold (../api/local-apps.ts LocalMcpSpec). */
const MAX_ARGS = 100
const MAX_ENV = 20

export type PasteStyle = CommandStyle

/** One value the card seals: an env variable's, a header's or an argument's. */
export interface SecretField {
  /** where it goes: the program's environment, a request header, an argument of the program, or a query parameter of
   * the address (the item's url keeps the parameter with an empty value; `name` is the parameter) */
  to: 'env' | 'header' | 'arg' | 'url'
  /** the variable's name (API_KEY), the header's name (Authorization) or, for an argument, a name made from its flag */
  name: string
  /** the value as pasted; null when it was empty or a placeholder: the card asks for it */
  value: string | null
  /** text that stays in front of the value: "Bearer " of an Authorization header, "--api-key=" of an argument */
  prefix?: string
}

/** One argument: as written, or a sealed field's value (with the text around it). */
export type PastedArg = string | { secret: string; prefix?: string }

export type CliManager = 'npm' | 'pip' | 'pipx' | 'uv' | 'brew'

export type PastedItem =
  | { type: 'remote'; name: string; url: string; transport: 'http' | 'sse'; headers: string[]; secrets: SecretField[] }
  | { type: 'stdio'; name: string; command: string; args: PastedArg[]; env: string[]; cwd?: string; secrets: SecretField[] }
  | { type: 'cli'; manager: CliManager; packages: string[]; secrets: SecretField[] }

export type PasteReason =
  | 'empty' | 'too-long' | 'too-many' | 'shell' | 'reserved-env' | 'bad-env-name' | 'bad-header' | 'bad-url'
  | 'not-https' | 'bad-json' | 'not-a-command' | 'no-command' | 'unsupported-flag' | 'not-a-package' | 'not-global'
  | 'disabled' | 'secret-in-command' | 'dropped-env'

/** Why a part of the paste gave no item. `message` is fixed words (and a name that passed a name check), never a value. */
export interface PasteRefusal { reason: PasteReason; message: string }

/** `notes`: something left out of an item that was still made (a PATH setting); fixed words, never a value. */
export interface PasteResult { items: PastedItem[]; refused: PasteRefusal[]; notes: PasteRefusal[] }

// ---- small rules

/** Names a connector may not set: they would move its home, its temp folder, its program lookup or its network. */
export function reservedEnvName(name: string): boolean {
  const n = name.toUpperCase()
  return n === 'HOME' || n === 'TMPDIR' || n === 'PATH' || n === 'NO_PROXY' || n.endsWith('_PROXY')
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/
/** a name that may be written in a refusal: short, plain */
const sayName = (n: string) => (/^[A-Za-z0-9_.-]{1,64}$/.test(n) && !findSecrets(n).length ? n : null)

/**
 * A value that stands for "put your key here" rather than a key: empty, `<…>`, `${VAR}`, `$VAR`, `%VAR%`, `{{…}}`,
 * `your-api-key`, `YOUR_TOKEN_HERE`, `xxx`, `***`, `...`, `changeme`, or just the word key/token/secret/password.
 */
export function isPlaceholder(v: string): boolean {
  const t = v.trim()
  if (!t) return true
  if (/^<[^<>]*>$|^\[[^[\]]*\]$|^\{\{.*\}\}$/.test(t)) return true
  if (/^\$\{[^}]*\}$|^\$[A-Za-z_][A-Za-z0-9_]*$|^%[A-Za-z_][A-Za-z0-9_]*%$|^\$env:[A-Za-z_][A-Za-z0-9_]*$/i.test(t)) return true
  if (/^(\*+|\.+|_+|-+)$/.test(t) || /^x{3,}([-_]x{3,})*$/i.test(t)) return true
  if (/\.\.\.$|…$/.test(t) && t.length < 24) return true
  if (/^(your|insert|enter|replace|paste)[-_ ]/i.test(t) || /^your(?=[A-Z])/.test(t) || /[-_ ]here$/i.test(t)) return true
  return /^(changeme|change[-_]me|placeholder|todo|tbd|secret|token|password|api[-_ ]?key|key)$/i.test(t)
}

/** a sealed field; a placeholder becomes one with no value */
const field = (to: SecretField['to'], name: string, raw: string, prefix?: string): SecretField => {
  const f: SecretField = { to, name, value: isPlaceholder(raw) ? null : raw }
  if (prefix) f.prefix = prefix
  return f
}

/** a header's value as a field: "Bearer x" keeps "Bearer " in front */
const headerField = (name: string, raw: string): SecretField => {
  const r = raw.trim()
  const m = /^(Bearer|Basic|Token|Bot)(?:\s+|$)/i.exec(r)
  return m ? field('header', name, r.slice(m[0].length), `${m[1]} `) : field('header', name, r)
}

/** An env name check: a refusal, or null when the name may be used. */
function envRefusal(name: string): PasteRefusal | null {
  if (hasSecret(name)) return { reason: 'bad-env-name', message: 'A setting name looks like a key; a key goes in the value.' }
  if (!ENV_NAME.test(name) || !LocalEnvName.safeParse(name).success) {
    const n = sayName(name)
    return { reason: 'bad-env-name', message: n ? `"${n}" is not a setting name (letters, digits and _ only).` : 'A setting name has characters a setting name cannot have.' }
  }
  if (reservedEnvName(name)) return { reason: 'reserved-env', message: `A connector cannot set ${name}: Trina sets it for the program.` }
  return null
}

const SHELL_MESSAGE = 'This line has shell syntax (a pipe, ;, &&, a redirect, $(…), backticks or an unclosed quote). Trina never runs a shell: paste one command per line.'

// ---- names

/** A connector name from a package, an image, a script or a host: lower case, letters, digits and -, at most 40. */
export function nameFrom(raw: string): string {
  let s = raw.trim()
  s = s.replace(/^[a-z]+:\/\//i, '')
  s = s.replace(/^@[^/]+\//, (m) => (/(^@modelcontextprotocol\/|^@mcp\/)/i.test(m) ? '' : m.slice(1).replace('/', '-')))
  s = s.split(/[\\/]/).filter(Boolean).pop() ?? s
  s = s.replace(/(?<=.)[:@].*$/, '') // a version or a tag
  s = s.replace(/\.(m?js|cjs|ts|py|exe|cmd|bat|jar)$/i, '')
  s = s.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  s = s.replace(/^(mcp-server-|server-|mcp-)/, '').replace(/(-mcp-server|-server-mcp|-mcp|-server)$/, '')
  s = s.replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return s || 'server'
}

/** a name given in the paste (claude mcp add <name>, a JSON key), made safe the same way */
const givenName = (raw: string) => {
  const s = raw.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 40)
  return s || 'server'
}

// ---- programs

/** a program's own name: no folder, no Windows ending, lower case */
const programBase = (p: string) => p.split(/[\\/]/).pop()!.toLowerCase().replace(/\.(exe|cmd|bat|ps1|com)$/, '')

/** Programs that start an MCP server from a package, an image or a script. */
const LAUNCHERS = new Set(['npx', 'bunx', 'uvx', 'pnpx', 'node', 'nodejs', 'deno', 'bun', 'python', 'python3', 'py', 'uv', 'pnpm', 'yarn', 'pipx', 'docker', 'podman', 'java', 'go', 'dotnet', 'ruby', 'php'])

/** `npx.cmd`, `node.exe` → `npx`, `node`: a launcher named without a folder runs by its plain name on every system
 * (the desktop app finds the .cmd shim on Windows); a full path stays as written. */
const plainProgram = (p: string) => (/[\\/]/.test(p) ? p : LAUNCHERS.has(programBase(p)) || ['claude', 'codex', 'pip', 'pip3', 'brew', 'cmd', 'env'].includes(programBase(p)) ? programBase(p) : p)

/** looks like a program the person means to run: a launcher, a path, or a file that runs */
const looksProgram = (p: string) => LAUNCHERS.has(programBase(p)) || (/[\\/]/.test(p) && /^[\w.~:\\/ ()@+-]+$/.test(p) && /\w/.test(p)) || /^[\w.-]+\.(exe|cmd|bat|js|mjs|py|sh)$/i.test(p)

/** cmd /c X…, cmd.exe /s /c "X …": the inner command (Windows' wrapper for npx in Claude Desktop configs) */
function unwrapCmd(argv: string[], style: PasteStyle): string[] | null {
  let a = argv
  for (let guard = 0; guard < 4 && a.length && programBase(a[0]!) === 'cmd'; guard++) {
    let i = 1
    while (i < a.length && /^\/[a-z]$/i.test(a[i]!) && !/^\/[ck]$/i.test(a[i]!)) i++
    if (!/^\/[ck]$/i.test(a[i] ?? '')) return null
    const rest = a.slice(i + 1)
    // cmd /c "npx -y pkg": one argument that is the whole line
    if (rest.length === 1 && /\s/.test(rest[0]!)) {
      const inner = splitCommand(rest[0]!, 'windows') ?? (style === 'posix' ? splitCommand(rest[0]!, 'posix') : null)
      if (!inner) return null
      a = inner
    } else a = rest
  }
  return a.length ? a : null
}

// ---- secrets in arguments

/** A flag whose value is a key: one of its words (split on - and _) is a key word or ends in one (--api-key,
 * --apikey, --access-token, --client-secret, --password, --pat), and its last word does not say the value is
 * something else (--token-file, --key-env-var, --secret-name). */
const SECRET_WORD = /^(key|token|secret|password|passwd|pat|auth|credentials?|[a-z]*(key|token|secret|password))$/
const NOT_SECRET_WORD = /^(file|path|dir|env|var|name|id|url|type|header|helper|length|size|count|prefix|store|ring|chain|board|limit|ttl|mode)$/
function isSecretFlag(f: string): boolean {
  if (!/^--?[A-Za-z][A-Za-z0-9_-]*$/.test(f)) return false
  const words = f.replace(/^-+/, '').toLowerCase().split(/[-_]+/).filter(Boolean)
  return words.some((w) => SECRET_WORD.test(w)) && !NOT_SECRET_WORD.test(words[words.length - 1]!) && !/^(monkey|turkey|hockey|jockey)$/.test(words[words.length - 1]!)
}

/** an option rather than a value: --word, --word=…, or -x (a value such as -abcd1234 is not one) */
const looksFlag = (a: string) => /^--[A-Za-z][A-Za-z0-9-]*(=.*)?$/s.test(a) || /^-[A-Za-z]$/.test(a)

/** text that holds a key (findSecrets) */
const hasSecret = (v: string) => findSecrets(v).length > 0

const flagFieldName = (flag: string) => {
  const n = flag.replace(/^-+/, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60)
  return n && !hasSecret(n) && !hasSecret(flag) ? n : 'SECRET'
}

/** Arguments with their keys taken out into fields (names unique against `taken`). */
function liftArgs(args: string[], taken: Set<string>, secrets: SecretField[]): PastedArg[] {
  const out: PastedArg[] = []
  const next = new Map<string, number>()
  const unique = (base: string) => {
    let n = base, k = next.get(base) ?? 2
    while (taken.has(n)) n = `${base}_${k++}`
    next.set(base, k)
    taken.add(n)
    return n
  }
  const lift = (base: string, raw: string, prefix?: string): PastedArg => {
    // a prefix that itself reads as a key: the whole argument is the field
    if (prefix && hasSecret(prefix)) return lift('SECRET', prefix + raw)
    const name = unique(base)
    secrets.push(field('arg', name, raw))
    return prefix ? { secret: name, prefix } : { secret: name }
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    const eq = /^(--?[A-Za-z0-9][A-Za-z0-9-_]*)=(.*)$/s.exec(a)
    if (eq && isSecretFlag(eq[1]!) && !hasSecret(eq[1]!)) { out.push(lift(flagFieldName(eq[1]!), eq[2]!, `${eq[1]}=`)); continue }
    if (isSecretFlag(a) && !hasSecret(a) && i + 1 < args.length && !looksFlag(args[i + 1]!)) {
      out.push(a)
      out.push(lift(flagFieldName(a), args[++i]!))
      continue
    }
    // a key on its own, as findSecrets reads one (not an image digest)
    if (!/sha256:/i.test(a) && findSecrets(a).length) {
      const spans = findSecrets(a)
      const s = spans[0]!
      if (spans.length === 1 && s.end === a.length) { out.push(lift('SECRET', a.slice(s.start), s.start ? a.slice(0, s.start) : undefined)); continue }
      out.push(lift('SECRET', a))
      continue
    }
    out.push(a)
  }
  // a value that is a secret in one place is a secret everywhere in the item: the same text left as a plain argument
  // (written twice, or also set as a setting) goes through the same field
  const known = secrets.filter((f) => f.value && f.value.length >= 8)
  return out.map((a) => {
    if (typeof a !== 'string') return a
    const f = known.find((x) => a.includes(x.value!))
    if (!f) return a
    if (a === f.value) return f.to === 'arg' ? { secret: f.name } : lift(f.name, a)
    if (a.endsWith(f.value!) && f.to === 'arg') return { secret: f.name, prefix: a.slice(0, -f.value!.length) }
    return lift('SECRET', a)
  })
}

// ---- building items

interface Draft { name?: string; command: string; args: string[]; env: [string, string][]; cwd?: string }

class Builder {
  readonly items: PastedItem[] = []
  readonly refused: PasteRefusal[] = []
  readonly notes: PasteRefusal[] = []
  private names = new Set<string>()

  note(reason: PasteReason, message: string): void {
    if (this.notes.length < MAX_REFUSALS && !this.notes.some((r) => r.message === message)) this.notes.push({ reason, message })
  }

  refuse(reason: PasteReason, message: string): void {
    if (this.refused.length < MAX_REFUSALS && !this.refused.some((r) => r.reason === reason && r.message === message)) this.refused.push({ reason, message })
  }

  private uniqueName(raw: string): string {
    const n = hasSecret(raw) ? 'server' : raw
    let name = n, k = 2
    while (this.names.has(name)) name = `${n.slice(0, 36)}-${k++}`
    this.names.add(name)
    return name
  }

  private push(item: PastedItem): void {
    if (this.items.length >= PASTE_MAX_ITEMS) { this.refuse('too-many', `A paste gives at most ${PASTE_MAX_ITEMS} connectors; the rest were left out.`); return }
    this.items.push(item)
  }

  /** a program: env names checked, keys lifted out of its arguments */
  stdio(d: Draft, style: PasteStyle): void {
    let argv = [d.command, ...d.args]
    if (programBase(d.command) === 'cmd') {
      const inner = unwrapCmd(argv, style)
      if (!inner) { this.refuse('no-command', 'A cmd /c line has no command after it.'); return }
      argv = inner
    }
    // a command with spaces and no arguments ("command": "npx -y pkg")
    if (argv.length === 1 && /\s/.test(argv[0]!) && !/^[A-Za-z]:[\\/]|^\//.test(argv[0]!)) {
      const split = splitCommand(argv[0]!, style)
      if (!split) { this.refuse('shell', SHELL_MESSAGE); return }
      argv = split
      if (programBase(argv[0]!) === 'cmd') { const inner = unwrapCmd(argv, style); if (!inner) { this.refuse('no-command', 'A cmd /c line has no command after it.'); return } argv = inner }
    }
    const command = plainProgram(argv[0]!.trim())
    if (!command || /[\0\r\n]/.test(command)) { this.refuse('no-command', 'A server has no command to run.'); return }
    const env = [...d.env]
    let args = argv.slice(1)
    // what a stored program may hold (LocalMcpSpec: 100 arguments, 20 settings)
    if (args.length > MAX_ARGS) { this.refuse('too-long', `A command may have at most ${MAX_ARGS} arguments.`); return }
    // docker run -e K=V: the value moves into the environment, docker reads it from there (-e K)
    if (['docker', 'podman'].includes(programBase(command))) args = dockerEnv(args, env)
    const secrets: SecretField[] = []
    const names: string[] = []
    for (const [k, v] of env) {
      // nvm-style configs set PATH so the program finds node: Trina sets PATH itself, so it is left out, not refused
      if (k.toUpperCase() === 'PATH') { this.note('dropped-env', 'A PATH setting was left out: Trina sets PATH for the program.'); continue }
      const r = envRefusal(k)
      if (r) { this.refuse(r.reason, r.message); return }
      if (names.includes(k)) continue
      names.push(k)
      secrets.push(field('env', k, v))
    }
    if (names.length > MAX_ENV) { this.refuse('too-long', `A program may have at most ${MAX_ENV} settings.`); return }
    if (hasSecret(command) || (d.cwd && hasSecret(d.cwd))) { this.refuse('secret-in-command', 'The program or its folder looks like a key; paste the key as a setting instead.'); return }
    const lifted = liftArgs(args, new Set(names), secrets)
    // named after the arguments with their keys taken out (a key's place reads as an option, which is skipped)
    const plain = lifted.map((a) => (typeof a === 'string' ? a : '-'))
    const item: PastedItem = { type: 'stdio', name: this.uniqueName(d.name ? givenName(d.name) : nameFrom(guessPackage(command, plain))), command, args: lifted, env: names, secrets }
    if (d.cwd?.trim()) item.cwd = d.cwd.trim()
    this.push(item)
  }

  remote(rawName: string | undefined, rawUrl: string, transport: string | undefined, headers: [string, string][]): void {
    const read = readUrl(rawUrl)
    if (typeof read !== 'string') { this.refuse(read.reason, read.message); return }
    const secrets: SecretField[] = []
    const lifted = liftUrl(read, secrets)
    if (typeof lifted !== 'string') { this.refuse(lifted.reason, lifted.message); return }
    const url = lifted
    for (const [, v] of headers) if (v.trim().length >= 8 && url.includes(v.trim())) { this.refuse('bad-url', 'The address holds the same key as a header; Trina cannot keep one there.'); return }
    for (const f of secrets) if (f.value && f.value.length >= 8 && url.includes(f.value)) { this.refuse('bad-url', 'The address holds a key twice; Trina cannot keep one there.'); return }
    const names: string[] = []
    for (const [k, v] of headers) {
      if (!HEADER_NAME.test(k) || hasSecret(k)) { this.refuse('bad-header', 'A header name has characters a header name cannot have.'); return }
      if (names.some((n) => n.toLowerCase() === k.toLowerCase())) continue
      names.push(k)
      secrets.push(headerField(k, v))
    }
    const t = (transport ?? '').toLowerCase()
    const sse = t === 'sse' || (!t && /\/sse\/?$/i.test(new URL(url).pathname))
    this.push({ type: 'remote', name: this.uniqueName(rawName ? givenName(rawName) : nameFrom(new URL(url).hostname.replace(/^(www|mcp|api)\./, '').split('.')[0] ?? 'server')), url, transport: sse ? 'sse' : 'http', headers: names, secrets })
  }

  cli(manager: CliManager, packages: string[]): void {
    this.push({ type: 'cli', manager, packages, secrets: [] })
  }
}

/** docker's own options that take a value (the image is the first word that is neither an option nor its value) */
const DOCKER_VALUED = new RegExp('^(' + [
  '-e', '--env', '--env-file', '-v', '--volume', '--volumes-from', '--volume-driver', '--mount', '--tmpfs', '--name', '-p', '--publish', '--expose',
  '--network', '--net', '--network-alias', '--net-alias', '--ip', '--ip6', '--link', '--link-local-ip', '--mac-address', '--dns', '--dns-search',
  '--dns-option', '--dns-opt', '--add-host', '-h', '--hostname', '--domainname', '-w', '--workdir', '-u', '--user', '--group-add', '--userns',
  '--entrypoint', '--platform', '-l', '--label', '--label-file', '--annotation', '-a', '--attach', '-m', '--memory', '--memory-swap',
  '--memory-reservation', '--memory-swappiness', '--kernel-memory', '-c', '--cpu-shares', '--cpus', '--cpuset-cpus', '--cpuset-mems',
  '--cpu-period', '--cpu-quota', '--cpu-rt-period', '--cpu-rt-runtime', '--blkio-weight', '--blkio-weight-device', '--device-read-bps',
  '--device-write-bps', '--device-read-iops', '--device-write-iops', '--device', '--device-cgroup-rule', '--gpus', '--cap-add', '--cap-drop',
  '--security-opt', '--pid', '--ipc', '--uts', '--cgroupns', '--cgroup-parent', '--cidfile', '--isolation', '--runtime', '--pull', '--restart',
  '--shm-size', '--ulimit', '--sysctl', '--storage-opt', '--stop-signal', '--stop-timeout', '--oom-score-adj', '--pids-limit', '--log-driver',
  '--log-opt', '--health-cmd', '--health-interval', '--health-retries', '--health-timeout', '--health-start-period', '--health-start-interval',
  '--detach-keys', '--init-path', '--io-maxbandwidth', '--io-maxiops',
].join('|') + ')$')

/** -e K=V / --env K=V / --env=K=V → -e K, with K=V in env; -e K alone: a field to fill. Only docker's own options,
 * before the image: what follows the image is the container program's arguments. */
function dockerEnv(args: string[], env: [string, string][]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (!a.startsWith('-') && a !== 'run') { out.push(...args.slice(i)); break }
    if (a !== '-e' && a !== '--env' && DOCKER_VALUED.test(a) && i + 1 < args.length) { out.push(a, args[++i]!); continue }
    let kv: string | null = null
    if ((a === '-e' || a === '--env') && i + 1 < args.length) kv = args[++i]!
    else if (a.startsWith('--env=')) kv = a.slice(6)
    if (kv === null) { out.push(a); continue }
    const eq = kv.indexOf('=')
    const k = eq === -1 ? kv : kv.slice(0, eq)
    if (!env.some(([n]) => n === k)) env.push([k, eq === -1 ? '' : kv.slice(eq + 1)])
    // PATH is left out (Builder.stdio says so): docker must not pass it on either
    if (k.toUpperCase() !== 'PATH') out.push('-e', k)
  }
  return out
}

/** what to name a program after: the package, image or script it starts */
function guessPackage(command: string, args: string[]): string {
  const base = programBase(command)
  const firstPlain = (from: number, valued: RegExp = /^$/) => {
    for (let i = from; i < args.length; i++) {
      const a = args[i]!
      if (a.startsWith('-')) { if (valued.test(a) && !a.includes('=')) i++; continue }
      return a
    }
    // a launcher with nothing to name it after (its package was a key): "server"
    return LAUNCHERS.has(base) ? '' : command
  }
  if (base === 'docker' || base === 'podman') {
    const run = args.indexOf('run')
    return firstPlain(run === -1 ? 0 : run + 1, DOCKER_VALUED)
  }
  if (['pnpm', 'yarn'].includes(base) && args[0] === 'dlx') return firstPlain(1)
  if (base === 'pipx' && args[0] === 'run') return firstPlain(1, /^--spec$/)
  if (base === 'uv' && args[0] === 'run') return firstPlain(1, /^--(with|from|python|directory)$/)
  if (base === 'uv' && args[0] === 'tool' && args[1] === 'run') return firstPlain(2, /^--(with|from|python)$/)
  if (base.startsWith('python') || base === 'py') { const m = args.indexOf('-m'); if (m !== -1 && args[m + 1]) return args[m + 1]! }
  if (base === 'bun' && (args[0] === 'x' || args[0] === 'run')) return firstPlain(1)
  if (base === 'go' && args[0] === 'run') return firstPlain(1)
  if (base === 'java') { const j = args.indexOf('-jar'); if (j !== -1 && args[j + 1]) return args[j + 1]! }
  if (base === 'npx' || base === 'bunx' || base === 'uvx' || base === 'pnpx') return firstPlain(0, /^(-p|--package|--from|--with|--python)$/)
  return LAUNCHERS.has(base) ? firstPlain(0) : command
}

/**
 * An address with its keys taken out: a query parameter named like a key (api_key, apiKey, token, access_token, …) or
 * whose value findSecrets flags becomes a 'url' field, and the address keeps that parameter with an empty value. A user
 * or password in the address, or a key elsewhere in it (a path segment, a host label), is refused with fixed words:
 * there is no parameter to put it back into.
 */
function liftUrl(href: string, secrets: SecretField[]): UrlRead {
  const u = new URL(href)
  if (u.username || u.password) return { reason: 'bad-url', message: 'The address has a user name or password in it; Trina cannot keep one there. Use a header for the key instead.' }
  if (u.hash && hasSecret(u.hash)) return { reason: 'bad-url', message: 'The address has a key after its #; Trina cannot keep one there.' }
  const names: string[] = []
  for (const [k, v] of [...u.searchParams]) {
    if (!(isSecretFlag(`--${k}`) || /^(apikey|api_key|key|token|access_token|auth|sig|signature|code)$/i.test(k) || hasSecret(v))) continue
    if (names.includes(k)) continue
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(k) || hasSecret(k)) return { reason: 'bad-url', message: 'The address has a key in a parameter name; Trina cannot keep one there.' }
    names.push(k)
    secrets.push(field('url', k, v))
    u.searchParams.set(k, '')
  }
  // the rest of the query was read value by value above (findSecrets reads "key=&b=c" as an assignment)
  const out = u.href
  if (hasSecret(`${u.protocol}//${u.host}${u.pathname}`) || [...u.searchParams.keys()].some(hasSecret)) return { reason: 'bad-url', message: 'The address has a key in its path or host; Trina cannot keep one there.' }
  return out
}

type UrlRead = string | PasteRefusal
/** https, or http only on this computer; no spaces; at most 2000 characters */
function readUrl(raw: string): UrlRead {
  const v = raw.trim()
  let u: URL
  try { u = new URL(v) } catch { return { reason: 'bad-url', message: 'An address could not be read.' } }
  if (v.length > 2000 || /\s/.test(v) || !u.hostname) return { reason: 'bad-url', message: 'An address could not be read.' }
  const local = u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(u.hostname)
  if (u.protocol !== 'https:' && !local) return { reason: 'not-https', message: 'A server address must start with https://.' }
  return u.href
}

// ---- command lines

/** claude mcp add's options and whether each takes a value; -e and -H take several (until the next option) */
const CLAUDE_OPTS: Record<string, { key: string; many?: RegExp }> = {
  '-s': { key: 'scope' }, '--scope': { key: 'scope' },
  '-t': { key: 'transport' }, '--transport': { key: 'transport' },
  '-e': { key: 'env', many: /^[A-Za-z_][A-Za-z0-9_]*=/s }, '--env': { key: 'env', many: /^[A-Za-z_][A-Za-z0-9_]*=/s },
  '-H': { key: 'header', many: /^[A-Za-z0-9-]+:/ }, '--header': { key: 'header', many: /^[A-Za-z0-9-]+:/ },
  '--callback-port': { key: 'callback' }, '--client-id': { key: 'client' }, '--client-secret': { key: 'clientSecret' },
}

/** `K: V` → [K, V] */
const headerPair = (h: string): [string, string] | null => {
  const i = h.indexOf(':')
  return i > 0 ? [h.slice(0, i).trim(), h.slice(i + 1).trim()] : null
}
const envPair = (kv: string): [string, string] => {
  const i = kv.indexOf('=')
  return i === -1 ? [kv, ''] : [kv.slice(0, i), kv.slice(i + 1)]
}

function claudeAdd(args: string[], b: Builder, style: PasteStyle): void {
  const env: [string, string][] = []
  const headers: [string, string][] = []
  let transport: string | undefined
  const pos: string[] = []
  let i = 0
  const toAddress = () => ['http', 'sse', 'streamable-http'].includes(transport?.toLowerCase() ?? '') || /^https?:\/\//i.test(pos[1] ?? '')
  for (; i < args.length; i++) {
    const a = args[i]!
    if (a === '--') { i++; break }
    // after the name and a command, everything is the program's own; after an address, options are still claude's
    if (pos.length >= 2 && !toAddress()) break
    const eq = /^(--?[A-Za-z][A-Za-z-]*)=(.*)$/s.exec(a)
    const flag = eq ? eq[1]! : a
    const opt = Object.hasOwn(CLAUDE_OPTS, flag) ? CLAUDE_OPTS[flag]! : null
    if (!opt) {
      if (a.startsWith('-') && a.length > 1) { const n = sayName(flag); b.refuse('unsupported-flag', n ? `claude mcp add has no option ${n} that Trina reads.` : 'claude mcp add has an option Trina does not read.'); return }
      pos.push(a)
      continue
    }
    const values: string[] = []
    if (eq) values.push(eq[2]!)
    else if (i + 1 < args.length) values.push(args[++i]!)
    if (opt.many) while (i + 1 < args.length && opt.many.test(args[i + 1]!) && !args[i + 1]!.startsWith('-')) values.push(args[++i]!)
    for (const v of values) {
      if (opt.key === 'transport') transport = v
      else if (opt.key === 'env') env.push(envPair(v))
      else if (opt.key === 'header') { const h = headerPair(v); if (!h) { b.refuse('bad-header', 'A header is not written as "Name: value".'); return } headers.push(h) }
      // the scope is Claude Code's; the card picks Trina's (plan D1). OAuth options are for Claude Code's own sign-in.
    }
  }
  const rest = [...pos, ...args.slice(i)]
  const name = rest[0]
  const target = rest[1]
  if (!name || !target) { b.refuse('no-command', 'claude mcp add needs a name and a command or address.'); return }
  const t = transport?.toLowerCase()
  if (t && !['stdio', 'http', 'sse', 'streamable-http'].includes(t)) { b.refuse('unsupported-flag', 'claude mcp add has a transport Trina does not know (stdio, http or sse).'); return }
  if (t === 'http' || t === 'sse' || t === 'streamable-http' || (!t && /^https?:\/\//i.test(target))) {
    if (rest.length > 2) { b.refuse('no-command', 'An address takes no arguments after it.'); return }
    b.remote(name, target, t === 'sse' ? 'sse' : 'http', headers)
    return
  }
  b.stdio({ name, command: target, args: rest.slice(2), env }, style)
}

function claudeAddJson(args: string[], b: Builder, style: PasteStyle): void {
  const pos = args.filter((a, i) => !a.startsWith('-') && !['-s', '--scope'].includes(args[i - 1] ?? ''))
  if (pos.length < 2) { b.refuse('no-command', 'claude mcp add-json needs a name and a JSON server.'); return }
  const v = readJson(pos[1]!)
  if (v === undefined || !isObj(v)) { b.refuse('bad-json', 'The JSON could not be read.'); return }
  jsonServer(pos[0]!, v, b, style)
}

function codexAdd(args: string[], b: Builder, style: PasteStyle): void {
  const env: [string, string][] = []
  let url: string | undefined
  let bearer: string | undefined
  let name: string | undefined
  let i = 0
  for (; i < args.length; i++) {
    const a = args[i]!
    if (a === '--') { i++; break }
    const eq = /^(--?[A-Za-z][A-Za-z-]*)=(.*)$/s.exec(a)
    const flag = eq ? eq[1]! : a
    const value = () => (eq ? eq[2]! : args[++i] ?? '')
    if (flag === '--env') env.push(envPair(value()))
    else if (flag === '--url') url = value()
    else if (flag === '--bearer-token-env-var') bearer = value()
    else if (a.startsWith('-') && a.length > 1) { const n = sayName(flag); b.refuse('unsupported-flag', n ? `codex mcp add has no option ${n} that Trina reads.` : 'codex mcp add has an option Trina does not read.'); return }
    else if (!name) name = a
    else break
  }
  if (!name) { b.refuse('no-command', 'codex mcp add needs a name.'); return }
  if (url !== undefined) {
    // the token is in a variable on the person's computer: the card asks for it
    b.remote(name, url, 'http', bearer ? [['Authorization', 'Bearer ']] : [])
    return
  }
  const cmd = args.slice(i)
  if (!cmd.length) { b.refuse('no-command', 'codex mcp add needs a command after --, or --url.'); return }
  b.stdio({ name, command: cmd[0]!, args: cmd.slice(1), env }, style)
}

const NPM_PACKAGE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(@[A-Za-z0-9-._~^<>=|*+ ]+)?$/
const PIP_PACKAGE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,._-]+\])?((==|>=|<=|~=|!=|>|<)[A-Za-z0-9.*+!_-]+(,(==|>=|<=|~=|!=|>|<)[A-Za-z0-9.*+!_-]+)*)?$/
const BREW_PACKAGE = /^[a-z0-9][a-z0-9@+._-]*(\/[a-z0-9][a-z0-9@+._-]*){0,2}$/

/** An install line's packages; flags outside `allowed` refuse it (they could point at another registry or a file). */
function install(manager: CliManager, words: string[], allowed: RegExp, pkg: RegExp, b: Builder): void {
  const packages: string[] = []
  for (const w of words) {
    if (w.startsWith('-')) {
      if (allowed.test(w)) continue
      const n = sayName(w.split('=')[0]!)
      b.refuse('unsupported-flag', n ? `The install option ${n} is not one Trina runs.` : 'The install line has an option Trina does not run.')
      return
    }
    if (!pkg.test(w) || hasSecret(w)) { b.refuse('not-a-package', 'An install line names something that is not a package name (a file, a folder or an address).'); return }
    if (!packages.includes(w)) packages.push(w)
  }
  if (!packages.length) { b.refuse('not-a-package', 'The install line names no package.'); return }
  b.cli(manager, packages)
}

const GLOBAL = /^(-g|--global|--location=global)$/

/** One command line's words: which family it is, and its item. */
function commandLine(argv0: string[], b: Builder, style: PasteStyle): void {
  let argv = argv0
  // env K=V … and K=V … in front: the program's settings
  const env: [string, string][] = []
  if (programBase(argv[0]!) === 'env') argv = argv.slice(1)
  let lead = 0
  while (lead < argv.length - 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[lead]!)) env.push(envPair(argv[lead++]!))
  argv = argv.slice(lead)
  if (!argv.length) { b.refuse('no-command', 'A line sets settings but runs nothing.'); return }
  if (programBase(argv[0]!) === 'cmd') {
    const inner = unwrapCmd(argv, style)
    if (!inner) { b.refuse('no-command', 'A cmd /c line has no command after it.'); return }
    argv = inner
  }
  const prog = programBase(argv[0]!)
  const [a1, a2] = [argv[1]?.toLowerCase(), argv[2]?.toLowerCase()]
  const rest = (n: number) => argv.slice(n)

  if (argv.length === 1 && /^https?:\/\//i.test(argv[0]!)) { b.remote(undefined, argv[0]!, undefined, []); return }
  if (prog === 'claude' && a1 === 'mcp') {
    if (a2 === 'add') return claudeAdd(rest(3), b, style)
    if (a2 === 'add-json') return claudeAddJson(rest(3), b, style)
    b.refuse('not-a-command', 'Only claude mcp add and claude mcp add-json add a server.')
    return
  }
  if (prog === 'codex' && a1 === 'mcp') {
    if (a2 === 'add') return codexAdd(rest(3), b, style)
    b.refuse('not-a-command', 'Only codex mcp add adds a server.')
    return
  }
  // installs
  if (prog === 'npm' && ['i', 'install', 'add', 'isntall', 'in'].includes(a1 ?? '')) {
    if (!rest(2).some((w) => GLOBAL.test(w))) { b.refuse('not-global', 'An npm install without -g installs into a project folder; add -g to install a program.'); return }
    return install('npm', rest(2), /^(-g|--global|--location=global|--no-fund|--no-audit|--silent|-s|--quiet|-q|--yes|-y)$/, NPM_PACKAGE, b)
  }
  if ((prog === 'pnpm' || prog === 'bun') && ['add', 'install', 'i'].includes(a1 ?? '')) {
    if (!rest(2).some((w) => GLOBAL.test(w))) { b.refuse('not-global', 'An install without -g installs into a project folder; add -g to install a program.'); return }
    return install('npm', rest(2), /^(-g|--global|--silent|-s)$/, NPM_PACKAGE, b)
  }
  if (prog === 'yarn' && a1 === 'global' && a2 === 'add') return install('npm', rest(3), /^(--silent|-s)$/, NPM_PACKAGE, b)
  const pipAt = prog === 'pip' || prog === 'pip3' ? 1 : (prog.startsWith('python') || prog === 'py') && argv[1] === '-m' && /^pip3?$/.test(argv[2] ?? '') ? 3 : -1
  if (pipAt !== -1 && argv[pipAt]?.toLowerCase() === 'install') return install('pip', rest(pipAt + 1), /^(--user|-U|--upgrade|-q|--quiet|--no-cache-dir)$/, PIP_PACKAGE, b)
  if (prog === 'pipx' && a1 === 'install') return install('pipx', rest(2), /^(--force|-f|--quiet|-q)$/, PIP_PACKAGE, b)
  if (prog === 'uv' && a1 === 'tool' && a2 === 'install') return install('uv', rest(3), /^(--force|-q|--quiet)$/, PIP_PACKAGE, b)
  if (prog === 'brew' && a1 === 'install') return install('brew', rest(2), /^(--cask|--formula|-q|--quiet)$/, BREW_PACKAGE, b)
  if (prog === 'docker' || prog === 'podman') {
    if (a1 !== 'run') { b.refuse('not-a-command', 'Only docker run starts a server.'); return }
  }
  if (!looksProgram(argv[0]!)) { b.refuse('not-a-command', 'A line is not a command Trina reads (npx, uvx, docker run, claude mcp add, an install line or an address).'); return }
  b.stdio({ command: argv[0]!, args: rest(1), env }, style)
}

/** Text as command lines: code fences, prompts ($ , > , PS C:\>) and comments dropped, \ and ^ line ends joined. */
function commandLines(text: string): string[] {
  const lines: string[] = []
  let cur = ''
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/\s+$/, '')
    if (!cur) {
      line = line.replace(/^\s*(\$|>|PS [^>]*>)\s+/, '')
      if (/^\s*(```|~~~)/.test(line) || /^\s*(#|\/\/|REM\s|::)/i.test(line) || !line.trim()) continue
    }
    const join = /\s(\\|\^|`)$/.exec(line)
    if (join) { cur += line.slice(0, -1) + ' '; continue }
    lines.push((cur + line).trim())
    cur = ''
  }
  if (cur.trim()) lines.push(cur.trim())
  return lines
}

// ---- JSON

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** JSON with line and block comments and trailing commas (Cursor, VS Code): read as JSON; undefined when it is not. */
function readJson(text: string): unknown {
  try { return JSON.parse(text) } catch { /* JSONC below */ }
  let out = ''
  let i = 0
  const n = text.length
  while (i < n) {
    const c = text[i]!
    if (c === '"') {
      const from = i++
      while (i < n && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      out += text.slice(from, ++i)
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? n : end + 2
    } else { out += c; i++ }
  }
  out = out.replace(/,(\s*[}\]])/g, '$1')
  try { return JSON.parse(out) } catch { /* below */ }
  // "mcpServers": { … } pasted without its outer braces
  try { return JSON.parse(`{${out.replace(/,\s*$/, '')}}`) } catch { return undefined }
}

const looksServer = (v: unknown): v is Record<string, unknown> =>
  isObj(v) && (typeof v.command === 'string' || typeof v.url === 'string' || typeof v.serverUrl === 'string' || typeof v.httpUrl === 'string')

const strPairs = (v: unknown): [string, string][] | null => {
  if (v === undefined || v === null) return []
  if (!isObj(v)) return null
  const out: [string, string][] = []
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string') out.push([k, x])
    else if (typeof x === 'number' || typeof x === 'boolean') out.push([k, String(x)])
    else return null
  }
  return out
}

function jsonServer(name: string, s: Record<string, unknown>, b: Builder, style: PasteStyle): void {
  if (s.disabled === true || s.enabled === false) { const n = sayName(name); b.refuse('disabled', n ? `The server ${n} is turned off in the paste; it was left out.` : 'A server is turned off in the paste; it was left out.'); return }
  const url = [s.url, s.serverUrl, s.httpUrl].find((u): u is string => typeof u === 'string')
  if (typeof s.command !== 'string' && url !== undefined) {
    const headers = strPairs(s.headers)
    if (!headers) { b.refuse('bad-header', 'The headers are not name: text pairs.'); return }
    const t = typeof s.type === 'string' ? s.type : typeof s.transport === 'string' ? s.transport : undefined
    b.remote(name, url, t && /sse/i.test(t) ? 'sse' : t && /http/i.test(t) ? 'http' : typeof s.httpUrl === 'string' ? 'http' : undefined, headers)
    return
  }
  if (typeof s.command !== 'string' || !s.command.trim()) { b.refuse('no-command', 'A server has no command to run.'); return }
  const args = s.args === undefined ? [] : Array.isArray(s.args) && s.args.every((a) => typeof a === 'string' || typeof a === 'number') ? s.args.map(String) : null
  if (!args) { b.refuse('no-command', 'A server\'s args are not a list of text.'); return }
  const env = strPairs(s.env)
  if (!env) { b.refuse('bad-env-name', 'A server\'s env is not name: text pairs.'); return }
  b.stdio({ name, command: s.command, args, env, cwd: typeof s.cwd === 'string' ? s.cwd : undefined }, style)
}

function jsonPaste(v: unknown, b: Builder, style: PasteStyle): void {
  if (Array.isArray(v)) { for (const x of v.slice(0, PASTE_MAX_ITEMS + 1)) if (looksServer(x)) jsonServer(typeof x.name === 'string' ? x.name : 'server', x, b, style); else b.refuse('bad-json', 'A list item is not a server.'); return }
  if (!isObj(v)) { b.refuse('bad-json', 'The JSON is not a server or a list of servers.'); return }
  const mcp = isObj(v.mcp) ? v.mcp.servers : undefined
  const map = [v.mcpServers, v.servers, v.mcp_servers, v.context_servers, mcp].find(isObj)
  if (map) { for (const [k, s] of Object.entries(map)) isObj(s) ? jsonServer(k, s, b, style) : b.refuse('bad-json', 'A server in the list is not an object.'); return }
  if (looksServer(v)) { jsonServer(typeof v.name === 'string' ? v.name : 'server', v, b, style); return }
  const entries = Object.entries(v).filter(([, s]) => looksServer(s))
  if (entries.length) { for (const [k, s] of entries) jsonServer(k, s as Record<string, unknown>, b, style); return }
  b.refuse('bad-json', 'The JSON has no MCP server in it (mcpServers, servers, or a command or url).')
}

// ---- TOML

function tomlServer(s: CodexServer, b: Builder, style: PasteStyle): void {
  if (s.odd) { b.refuse('no-command', 'A server\'s command or args could not be read.'); return }
  if (s.command !== undefined) { b.stdio({ name: s.name, command: s.command, args: s.args ?? [], env: s.env, cwd: s.cwd }, style); return }
  if (s.url !== undefined) {
    const headers: [string, string][] = [...s.httpHeaders]
    // a header or a token held in a variable on the person's computer: the card asks for its value
    for (const [h] of s.envHttpHeaders) headers.push([h, ''])
    if (s.bearerVar && !headers.some(([h]) => h.toLowerCase() === 'authorization')) headers.push(['Authorization', 'Bearer '])
    b.remote(s.name, s.url, 'http', headers)
    return
  }
  b.refuse('no-command', 'A server has no command or url.')
}

// ---- the parser

/**
 * What a paste holds, as connector items and refusals. `style`: how a command line is read (the computer's; 'windows'
 * keeps backslashes in paths). Never throws.
 */
export function parsePasted(text: string, style: PasteStyle = 'posix'): PasteResult {
  const b = new Builder()
  try {
    if (typeof text !== 'string' || !text.trim()) { b.refuse('empty', 'Nothing was pasted.'); return out(b) }
    if (new TextEncoder().encode(text).length > PASTE_MAX_BYTES) { b.refuse('too-long', `A paste may be at most ${PASTE_MAX_BYTES / 1024} KB.`); return out(b) }
    const t = text.replace(/^\uFEFF/, '').trim()
    const unfenced = t.replace(/^(```|~~~)[A-Za-z0-9_-]*\s*\n([\s\S]*?)\n\s*(```|~~~)\s*$/, '$2').trim()
    // JSON, after any leading comments
    const head = unfenced.replace(/^(?:\s*(?:\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/))*\s*/, '')
    if (/^[{[]|^"[A-Za-z_]+"\s*:/.test(head) && !/^\[\s*mcp_servers/.test(head)) {
      const v = readJson(unfenced)
      if (v !== undefined) { jsonPaste(v, b, style); return out(b) }
      b.refuse('bad-json', 'The JSON could not be read.')
      return out(b)
    }
    if (/^\s*\[\s*mcp_servers\s*\.|^\s*mcp_servers\s*\./m.test(unfenced)) {
      const servers = codexServers(unfenced)
      if (!servers.length) b.refuse('bad-json', 'The [mcp_servers] table could not be read.')
      for (const s of servers.slice(0, PASTE_MAX_ITEMS + 1)) tomlServer(s, b, style)
      return out(b)
    }
    let lines = 0
    for (const line of commandLines(unfenced)) {
      if (++lines > PASTE_MAX_ITEMS * 4) break
      // a line that is JSON on its own (after a "claude mcp add-json" line would have it quoted)
      // an address on its own line, & and all (a query string is not shell syntax here: nothing is split)
      if (/^https?:\/\/\S+$/i.test(line)) { b.remote(undefined, line, undefined, []); continue }
      const argv = splitCommand(line, style)
      if (!argv) { b.refuse('shell', SHELL_MESSAGE); continue }
      commandLine(argv, b, style)
    }
    if (!b.items.length && !b.refused.length) b.refuse('empty', 'Nothing was pasted.')
  } catch {
    b.refuse('not-a-command', 'The paste could not be read.')
  }
  return out(b)
}

const out = (b: Builder): PasteResult => ({ items: b.items, refused: b.refused, notes: b.notes })

// ---- what a person pasted inside a message with other words

/** Words that start a command line Trina reads (a line's words before the first of them are the person's own). */
const STARTS = new Set([...LAUNCHERS, 'claude', 'codex', 'pip', 'pip3', 'brew'])
/** A word that is only letters (any script) with closing punctuation: "붙여줘", "부탁해요.", "please", "thanks!" */
const WORD = /^[\p{L}\p{M}]+[.!?~…,:;)]*$/u
const NON_ASCII_LETTER = /[^\x00-\x7F]/
/** The English words of a request that ends a line after a command ("… please", "… add this", "… thank you"). Only
 * these: a word such as use, set or for may be an argument of the command ("use staging", "set readonly") */
const EN_REQUEST = /^(please|pls|add|connect|install|this|it|thanks|thank|you|thx)$/i

/** The line's command without the person's words around it: what comes before its first command word, and a closing
 * request after it (words only, one of them not ASCII, as "붙여줘" / "추가해 주세요", or an English request such as
 * "please add it"). A word that is part of a path, a flag, a value or a package is never dropped. */
function lineCommand(line: string): string | null {
  const words = [...line.matchAll(/\S+/g)].map((m) => ({ w: m[0], at: m.index!, end: m.index! + m[0].length }))
  const open = (w: string) => w.replace(/^[`'"(<]+/, '')
  const at = words.findIndex(({ w }) => STARTS.has(programBase(open(w))) || /^https?:\/\//i.test(open(w)))
  if (at < 0) return null
  let end = words.length
  // the longest closing run of plain words that is a request: it starts at a request word (one not in ASCII, as
  // "붙여줘", or an English request word), and each of its ASCII words is an English request word. An ASCII word before
  // it ("readonly 붙여줘", "Documents 연결해줘") stays an argument
  const bare = (w: string) => w.replace(/[.!?~…,:;)]+$/, '')
  const request = (w: string) => NON_ASCII_LETTER.test(w) || EN_REQUEST.test(bare(w))
  for (let i = at + 1; i < words.length; i++) {
    const tail = words.slice(i).map((x) => x.w)
    if (tail.every((w) => WORD.test(w) && request(w))) { end = i; break }
  }
  let cmd = line.slice(words[at]!.at, words[end - 1]!.end)
  // inline code or quotes around the whole command: `npx -y x`
  const q = /^([`'"])([\s\S]*)\1$/.exec(cmd)
  if (q) cmd = q[2]!
  else if (/^`/.test(cmd) && !cmd.slice(1).includes('`')) cmd = cmd.slice(1)
  else if (/`$/.test(cmd) && !cmd.slice(0, -1).includes('`')) cmd = cmd.slice(0, -1)
  return cmd.trim() || null
}

/** Top-level {...} spans of the text, strings and escapes respected (a JSON block with words before or after it). */
function jsonSpans(text: string): string[] {
  const out: string[] = []
  let depth = 0, start = -1, inStr = false, esc = false
  for (let i = 0; i < text.length && out.length < PASTE_MAX_ITEMS * 4; i++) {
    const c = text[i]!
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
    if (c === '"' && depth > 0) inStr = true
    else if (c === '{') { if (depth++ === 0) start = i }
    else if (c === '}' && depth > 0 && --depth === 0) out.push(text.slice(start, i + 1))
  }
  return out
}

/**
 * The connector items a person pasted inside a message that also holds their own words ("npx -y … 붙여줘", a JSON block
 * and "add this", a fenced block between sentences), for the twin rule (samePasted against what the AI passed):
 * the whole message, each fenced block, each top-level JSON object and each command line without the words around it.
 * Only the person's words are dropped, never a part of a command, so a changed argument still differs. Never throws.
 */
export function pastedInText(text: string, style: PasteStyle = 'posix'): PastedItem[] {
  if (typeof text !== 'string' || !text.trim() || new TextEncoder().encode(text).length > PASTE_MAX_BYTES) return []
  const parts = new Set<string>([text])
  for (const m of text.matchAll(/(```|~~~)[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1/g)) parts.add(m[2]!)
  for (const j of jsonSpans(text)) parts.add(j)
  for (const line of commandLines(text)) { const c = lineCommand(line); if (c) parts.add(c) }
  const items: PastedItem[] = []
  for (const p of parts) for (const i of parsePasted(p, style).items) if (!items.some((x) => samePasted(x, i) && JSON.stringify(x.secrets) === JSON.stringify(i.secrets))) items.push(i)
  return items
}

// ---- exact compare

const argKey = (a: PastedArg) => (typeof a === 'string' ? ['s', a] : ['f', a.secret, a.prefix ?? ''])

/** What an item runs or reaches, without any value: two items with the same key are the same connector. */
export function pastedKey(i: PastedItem): string {
  if (i.type === 'remote') return JSON.stringify(['remote', i.url, i.transport, [...i.headers].map((h) => h.toLowerCase()).sort()])
  if (i.type === 'stdio') return JSON.stringify(['stdio', i.command, i.args.map(argKey), [...i.env].sort(), i.cwd ?? null])
  return JSON.stringify(['cli', i.manager, i.packages])
}

/**
 * Whether two items are identical: the same command and arguments, the same env names, the same address and header
 * names, the same packages. Names, values and secret field values are not compared (the "the person pasted this
 * themselves" check: a value can come from the card, the command cannot change).
 */
export function samePasted(a: PastedItem, b: PastedItem): boolean {
  return pastedKey(a) === pastedKey(b)
}

/** Whether two parse results hold the same items in the same order (samePasted for each). */
export function samePasteResult(a: PasteResult, b: PasteResult): boolean {
  return a.items.length === b.items.length && a.items.every((x, i) => samePasted(x, b.items[i]!))
}

/** Every field of a result that has no value yet: what the card asks for. */
export const fieldsToFill = (r: PasteResult): { item: number; field: SecretField }[] =>
  r.items.flatMap((it, item) => it.secrets.filter((f) => f.value === null).map((field) => ({ item, field })))
