// One run of a team CLI tool (docs/AGENTS/plan/20261211-0010-team-cli-run.md scope 3). The tool runs in an srt run of
// its own through tool.mjs (scripts/dev-env/srt/srt-tool.mjs): a fresh home and work folder that are deleted after it,
// no team folder, only the tool's hosts, the catalog's fixed environment and FAKE token. The proxy sets the real
// Authorization header for the tool's allowed API calls only; the real token reaches that proxy over a one-shot socket
// (handoff.ts), never an argv, a file or a process environment. The argv is checked against the tool's subcommand and
// flag list first (argv.ts). Its output is cut to OUTPUT_MAX and cleaned of the token, the fake token and srt's proxy
// login before anyone sees it; every run is an audit row. The AI tool and its card are PR 2b.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import { audit } from '../../admin/audit'
import { getRow } from '../../integrations/connections/store'
import { mayUseCliTool } from '../../integrations/connections/store'
import { DENIED_NAMES, DENIED_RANGES, devenvPaths, hostLists, RUN_ID_RE, serverFilesOutsideBase, SRT_PATHS, type ScopeLimits } from '../srt/config'
import { rmTreeHeld } from '../srt/held'
import { hideProxyLogin } from '../srt/proxy-login'
import { runsAsOwnAccount, templateUser, type SrtSystem } from '../srt/system'
import { checkArgv } from './argv'
import { catalogEntry, pinOf, toolPolicy, type CatalogEntry, type CatalogId, type ToolPlatform } from './catalog'
import { accountUid, handoffKey, sendToken } from './handoff'
import { binOf, readExit, teamToolPaths, toolPlatform } from './install'
import { getTool, isToolManager, PLAIN_ENV } from './store'
import { teamInForce, teamSetting } from '../setting'

export const TOOL_LIMITS: ScopeLimits = { cpus: 1, memoryMiB: 1024, pids: 128, runtimeMaxSec: 10 * 60 }
export const OUTPUT_MAX = 1024 * 1024

/** The team's dev environment is in force (devenv/setting.ts teamInForce: the server's flag, the team's switch and its
 * consent). Turned off, every team tool is hidden and refused (plan section 11), and stays installed. */
export const teamToolsOn = (db: Database): boolean => { try { return teamInForce(teamSetting(db)) } catch { return false } }

export interface ToolRunContext {
  db: Database
  base: string
  /** the install id (<ID>) */
  id: string
  teamRoot: string
  system: SrtSystem
  /** the token of a tool's row, unsealed (Integrations.cliToken) */
  token: (integrationId: string, tokenEnv: string) => string | null
  /** a run's id (tests) */
  runId?: () => string
  /** milliseconds a run may take (tests) */
  timeoutMs?: number
  /** the server's tool platform (default toolPlatform(); tests) */
  platform?: ToolPlatform | null
  /** the uids the handoff socket may belong to (default handoffOwners(); tests) */
  socketOwners?: readonly number[]
}

/** Whose the handoff socket may be: this server's account (the direct path) and, where runs are an account of their
 * own, that account (the run template's User=). */
export function handoffOwners(): number[] {
  const out = process.getuid ? [process.getuid()] : []
  if (runsAsOwnAccount()) { const u = accountUid(templateUser()); if (u !== null) out.push(u) }
  return out
}

export interface ToolRunResult {
  ok: boolean
  /** why it did not run, in words (refused before a process started) */
  refused?: string
  code?: number | null
  timedOut?: boolean
  stdout?: string
  stderr?: string
  /** request decisions of the proxy: refused hosts and refused API calls */
  blocked?: string[]
}

const rid = () => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789'; return [...crypto.randomBytes(16)].map((b) => a[b % 36]).join('') }
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** the folders of one run: `host` holds what only srt-tool.mjs and run-wrap (outside the sandbox) read and write (the
 * policy, the request log, the handoff socket, the output and exit files): the settings name it only in denyRead, so
 * the tool can neither read the policy nor forge its exit code. `home` and `work` are the tool's, fresh and deleted
 * after the run. Where runs are an account of their own, root's pass (mycel-ctl devenv-acl) gives that account `host`
 * from the run's arguments file only, and home and work from the settings. Short: the socket's path must fit
 * SUN_PATH_MAX */
export const toolRunPaths = (base: string, runId: string) => {
  if (!RUN_ID_RE.test(runId)) throw new Error('a tool run needs its run id')
  const root = path.join(devenvPaths(base).root, 'tr', runId)
  return { root, host: path.join(root, 'h'), home: path.join(root, 'home'), work: path.join(root, 'work'), tmp: path.join(devenvPaths(base).runTmp, runId), sock: path.join(root, 'h', 's') }
}

/** srt settings of one tool run */
export function toolSettings(e: CatalogEntry, o: { base: string; teamRoot: string; installDir: string; home: string; work: string; tmp: string; host: string; id?: string }) {
  const host = hostLists('linux')
  return {
    filesystem: {
      // the server's own files outside the base folder (its environment file in /etc, which the /etc read would open)
      denyRead: [...new Set([o.base, o.teamRoot, o.host, ...(o.id ? serverFilesOutsideBase(o.id) : []), ...host.denied])],
      allowRead: [...new Set([o.installDir, o.home, o.work, o.tmp, ...host.read])],
      allowWrite: [o.home, o.work, o.tmp],
      denyWrite: [] as string[],
    },
    network: {
      allowedDomains: [...e.hosts],
      deniedDomains: [...new Set([...e.refusedHosts, ...DENIED_NAMES])],
      deniedResolvedAddresses: [...DENIED_RANGES],
      allowLocalBinding: false,
      strictAllowlist: true,
      // the proxy terminates TLS so filterRequest sees each call (experimental in srt 0.0.81; the spike of #1373)
      tlsTerminate: {},
      requireHostMatch: true,
      ambiguousRequestTarget: 'refuse',
      stripResponseHeaders: ['set-cookie'],
      refuseOpaqueTunnels: true,
    },
    mandatoryDenySearchDepth: 3,
  }
}

/** The environment of a tool run: built from nothing, the catalog's fixed values and FAKE token, and the three names
 * srt-tool.mjs reads and removes before srt starts (never the token). */
export function toolEnv(e: CatalogEntry, o: { binDir: string; home: string; tmp: string; host: string; keySha256: string; sock: string; plain?: Record<string, string> }): Record<string, string> {
  // the admin's plain values (Cloudflare's account id): only the names the catalog takes for this tool, never over the
  // fixed environment or the fake token
  const plain = Object.fromEntries(Object.entries(o.plain ?? {}).filter(([k]) => PLAIN_ENV[e.id].includes(k)))
  return {
    ...plain,
    PATH: `${path.dirname(SRT_PATHS.node)}:${o.binDir}:/usr/bin:/bin`,
    HOME: o.home, TMPDIR: o.tmp, CLAUDE_CODE_TMPDIR: o.tmp, XDG_CONFIG_HOME: path.join(o.home, '.config'),
    NODE_USE_ENV_PROXY: '1', LANG: 'C.UTF-8', TERM: 'dumb',
    // plain text out: no colours, no Node process warnings (cleanOutput takes off what a tool prints anyway)
    NODE_NO_WARNINGS: '1', FORCE_COLOR: '0', NO_COLOR: '1',
    ...(e.id === 'gh' ? { GH_CONFIG_DIR: path.join(o.home, '.config', 'gh') } : {}),
    ...e.fixedEnv,
    [e.tokenEnv]: e.fakeToken,
    TRINA_TOOL_POLICY: path.join(o.host, 'policy.json'),
    TRINA_TOOL_SOCK: o.sock,
    TRINA_TOOL_KEY_SHA256: o.keySha256,
    TRINA_TOOL_LOG: path.join(o.host, 'log'),
  }
}

/** The values a run's output must never show, with their usual encodings. */
export function hiddenValues(token: string, fake: string): string[] {
  const out = new Set<string>()
  for (const v of [token, fake]) {
    if (!v) continue
    out.add(v)
    out.add(Buffer.from(v).toString('base64'))
    out.add(Buffer.from(v).toString('base64').replace(/=+$/, ''))
    out.add(Buffer.from(v).toString('base64url'))
    out.add(Buffer.from(v).toString('hex'))
    out.add(encodeURIComponent(v))
  }
  return [...out].filter((v) => v.length >= 8).sort((a, b) => b.length - a.length)
}
/** ANSI escape sequences: colours and cursor moves (CSI), operating-system commands (OSC, links) and lone escapes */
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g
/** lines that are about the sandbox, not the tool's answer: Node's process warnings (`(node:12) [UNDICI-EHPA] Warning:
 * …` and its "Use `node --trace-warnings`" line) and wrangler's notice that it uses the proxy srt sets */
const NOISE = [/^\(node:\d+\) (\[[A-Z0-9_-]+\] )?\w*Warning: /, /^\(Use `node --trace-warnings/, /Proxy environment variables detected/]

/** A run's printed output as people read it: no ANSI escapes, no sandbox notices. Before the token is hidden, so an
 * escape inside a printed token cannot keep it from being found. */
export function cleanOutput(text: string): string {
  const lines = text.replace(ANSI, '').replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  for (const l of lines) {
    if (NOISE.some((re) => re.test(l.trim()))) continue
    out.push(l)
  }
  return out.join('\n').replace(/^\n+/, '')
}

export function hide(text: string, values: readonly string[]): string {
  let t = hideProxyLogin(text)
  for (const v of values) t = t.split(v).join('••••')
  return t
}

const readCapped = (f: string, max: number) => {
  try {
    const fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try { const b = Buffer.alloc(max); const n = fs.readSync(fd, b, 0, max, 0); return b.subarray(0, n).toString('utf8') } finally { fs.closeSync(fd) }
  } catch { return '' }
}

/** Runs one subcommand of a team CLI tool for a person. Refuses in words, before a process starts, when the tool is
 * not ready, the person may not use it, the server cannot run it, or the argv is not on the tool's list. */
/** `check`: the admin page's Test and Replace token (service.ts checkTeamTool): only the entry's check command, by an
 * owner or admin whether or not the access rule names them; every other gate is the same. */
export async function runTool(ctx: ToolRunContext, o: { userId: string; tool: CatalogId; args: string[]; chatId?: string | null; check?: boolean }): Promise<ToolRunResult> {
  const e = catalogEntry(o.tool)
  const refuse = (why: string): ToolRunResult => {
    // the reason quotes the words it refused, which may hold the tool's token (pasted as an argument): the audit row
    // keeps them with the token hidden, as a run's own row does
    let secret: string | null = null
    try { const row = e ? getTool(ctx.db, e.id) : null; secret = row?.integrationId && e ? ctx.token(row.integrationId, e.tokenEnv) : null } catch {}
    const clean = (x: string) => (secret && e ? hide(x, hiddenValues(secret, e.fakeToken)) : x)
    audit(ctx.db, { actor: o.userId, action: 'team_cli.run', target: o.tool, detail: { refused: clean(why).slice(0, 500), sub: clean(o.args.slice(0, 2).join(' ')).slice(0, 80), chat: o.chatId ?? null, ...(o.check ? { check: true } : {}) } })
    return { ok: false, refused: why }
  }
  if (!e) return refuse('not a team CLI tool')
  if (!teamToolsOn(ctx.db)) return refuse("the team's dev environment is off, so its CLI tools do not run (an admin can turn it on)")
  const t = getTool(ctx.db, e.id)
  if (!t || t.state !== 'ready' || !t.integrationId) return refuse(`${e.name} is not set up for this team`)
  const row = getRow(ctx.db, t.integrationId)
  if (o.check) {
    if (!row || !isToolManager(ctx.db, o.userId)) return refuse('only an owner or admin tests a team tool')
    if (o.args.length !== e.check.length || o.args.some((a, i) => a !== e.check[i])) return refuse(`a test runs only \`${[e.id, ...e.check].join(' ')}\``)
  } else if (!row || !mayUseCliTool(ctx.db, row, o.userId)) return refuse(`${e.name} is not available to you: an admin decides who may use it`)
  const platform = ctx.platform === undefined ? toolPlatform() : ctx.platform
  if (!platform) return refuse('This server cannot run CLI tools (Linux x64 or arm64 only).')
  const pin = pinOf(e.id)
  if (!pin || pin.version !== t.version) return refuse(`${e.name} ${t.version} is not the catalog's version; an admin updates it`)
  const argv = checkArgv(e.id, o.args)
  if (!argv.ok) return refuse(argv.reason)
  const token = ctx.token(t.integrationId, e.tokenEnv)
  if (!token) return refuse(`${e.name}'s team token cannot be read; an admin adds it again`)
  const installDir = teamToolPaths(ctx.base).version(e.id, t.version)
  const bin = path.join(installDir, binOf(e, pin, platform))
  if (!fs.existsSync(bin)) return refuse(`${e.name} is not installed on this server`)

  const runId = (ctx.runId ?? rid)()
  const p = toolRunPaths(ctx.base, runId)
  const d = devenvPaths(ctx.base)
  // the output and exit files in the host folder: the run account writes them there (it cannot write devenv/run), the
  // sandbox cannot see them
  const files = { settings: path.join(d.run, `${runId}.json`), out: path.join(p.host, 'out'), err: path.join(p.host, 'err'), exit: path.join(p.host, 'exit') }
  const values = hiddenValues(token, e.fakeToken)
  const started = Date.now()
  try {
    for (const dir of [d.run, p.host, p.home, p.work, p.tmp]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(p.host, 'policy.json'), JSON.stringify(toolPolicy(e)), { mode: 0o600, flag: 'wx' })
    fs.writeFileSync(files.settings, JSON.stringify(toolSettings(e, { base: ctx.base, teamRoot: ctx.teamRoot, installDir, home: p.home, work: p.work, tmp: p.tmp, host: p.host, id: ctx.id })), { mode: 0o600, flag: 'wx' })
    for (const f of [files.out, files.err]) fs.writeFileSync(f, '', { mode: 0o600, flag: 'wx' })
    const key = handoffKey()
    const command = [bin, ...o.args].map(sq).join(' ')
    let ended = false
    const sp = await ctx.system.spawn({ runId, id: ctx.id, cwd: p.work, env: toolEnv(e, { binDir: path.dirname(bin), home: p.home, tmp: p.tmp, host: p.host, keySha256: key.sha256, sock: p.sock, plain: t.plainEnv }),
      limits: TOOL_LIMITS, exitFile: files.exit, settingsFile: files.settings, command, tool: true, stdoutFile: files.out, stderrFile: files.err, writable: [p.home, p.work, p.tmp] })
    void sp.exited.then(() => { ended = true })
    try { await sendToken(p.sock, key.key, token, { alive: () => !ended, owners: ctx.socketOwners ?? handoffOwners() }) } catch (err) {
      await ctx.system.stop(runId, sp.pid)
      await ctx.system.forget(runId)
      return refuse(`the run could not start: ${(err as Error).message}`)
    }
    const timeout = ctx.timeoutMs ?? TOOL_LIMITS.runtimeMaxSec * 1000
    const done = await Promise.race([sp.exited.then(() => true), Bun.sleep(timeout).then(() => false)])
    if (!done) { await ctx.system.stop(runId, sp.pid); await Promise.race([sp.exited, Bun.sleep(5000)]) }
    await ctx.system.forget(runId)
    const code = done ? readExit(files.exit) : null
    const stdout = hide(cleanOutput(readCapped(files.out, OUTPUT_MAX)), values)
    const stderr = hide(cleanOutput(readCapped(files.err, 64 * 1024)), values)
    const log = readCapped(path.join(p.host, 'log'), 256 * 1024).split('\n').filter(Boolean)
    const blocked = log.filter((l) => l.startsWith('refused ') || / deny( |$)/.test(l)).map((l) => hide(l, values).slice(0, 300)).slice(0, 20)
    audit(ctx.db, { actor: o.userId, action: 'team_cli.run', target: e.id, detail: {
      sub: argv.key, args: hide(o.args.join(' '), values).slice(0, 500), version: t.version, exit: code, timedOut: !done, ms: Date.now() - started, blocked, chat: o.chatId ?? null,
      ...(o.check ? { check: true } : {}),
    } })
    return { ok: done && code === 0, code, timedOut: !done, stdout, stderr, blocked }
  } finally {
    try { fs.rmSync(files.settings, { force: true }) } catch {}
    // the run account may have written there: removed name by name, never through a link
    rmTreeHeld(p.root)
    rmTreeHeld(p.tmp)
  }
}
