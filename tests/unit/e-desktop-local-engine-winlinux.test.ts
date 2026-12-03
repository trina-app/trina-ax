// The side panel's local engines on Windows and Linux (docs/decisions/20261203-local-engines-winlinux.md), on any
// computer: a fake Windows (files by path, without case) for the lookup, the launch of an .exe or an npm shim's
// node.exe (never cmd.exe), the refusal of a batch file npm did not make, one PATH in the child's environment, the stop
// by taskkill of our own child's PID, and where the CLIs work. The real run on a Windows PC is in the PR.
import { afterEach, describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { engineDataDir, engineLaunch, engineSearchDirs } from '../../desktop/src/common/local-engine'
import { envFor } from '../../desktop/src/common/local-apps'
import type { ProgramHost } from '../../desktop/src/common/programs'
import { LocalEngines } from '../../desktop/src/main/local-engines'

const TEAM = 'https://acme.trina.test'
const ORIGIN = 'chrome-extension://abc/'
const HOME = 'C:\\Users\\qa'
const LOCAL = `${HOME}\\AppData\\Local`
const ROAMING = `${HOME}\\AppData\\Roaming`
const NPM = `${ROAMING}\\npm`
const NODEJS = 'C:\\Program Files\\nodejs'
const WIN_ENV = { PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS;.JS;.PS1', SystemRoot: 'C:\\Windows', USERPROFILE: HOME, LOCALAPPDATA: LOCAL, APPDATA: ROAMING, Path: `${NODEJS};C:\\Windows\\System32` }

const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lew-'))
  cleanup.push(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}

/** cmd-shim's .cmd (npm's global bins), as npm writes it */
const CMD_SHIM = (target: string) => [
  '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`, '',
].join('\r\n')
/** cmd-shim's .cmd for a package whose bin is an .exe (Claude Code's npm package since its native binary) */
const EXE_SHIM = (target: string) => ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', `"%dp0%\\${target}"   %*`, ''].join('\r\n')

/** a Windows computer with these files (paths compared without case, as Windows does) */
function winHost(files: Record<string, string>, reg: string[] | null = null): Partial<ProgramHost> {
  const at = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v]))
  return {
    platform: 'win32', home: HOME, env: WIN_ENV,
    isFile: (p) => at.has(p.toLowerCase()), isExecutable: () => true,
    readText: (p) => at.get(p.toLowerCase()) ?? null,
    registryPath: async () => reg,
  }
}

/** a child process stand-in: records stdin, exits when told */
class FakeChild extends EventEmitter {
  pid: number
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  input = ''
  killed: (string | undefined)[] = []
  constructor(pid: number) { super(); this.pid = pid; this.stdin.on('data', (b) => { this.input += String(b) }) }
  kill(s?: string) { this.killed.push(s); return true }
  exit(code: number) { this.stdout.end(); this.stderr.end(); setTimeout(() => this.emit('close', code), 5) }
}

/** LocalEngines on a fake Windows: status checks answer signed in with the team's MCP; spawn hands out FakeChild */
function winEngines(files: Record<string, string>, o: { reg?: string[]; killTree?: (pid: number) => void } = {}) {
  const checks: { file: string; args: string[]; opts: Record<string, unknown> }[] = []
  const spawns: { file: string; args: string[]; opts: Record<string, unknown>; child: FakeChild }[] = []
  let pid = 4000
  const execFile = ((file: string, args: string[], opts: Record<string, unknown>, cb: (err: unknown, out: string) => void) => {
    checks.push({ file, args, opts })
    const a = args.slice(-2).join(' ')
    const out = a.endsWith('--version') ? '2.1.0 (Claude Code)' : a === 'auth status' ? '{"loggedIn":true}' : a === 'mcp list' ? `trina-ax: ${TEAM}/mcp (HTTP) - ✔ Connected` : ''
    setTimeout(() => cb(null, out), 1)
    return { pid: 1, kill: () => true }
  }) as unknown as typeof import('node:child_process').execFile
  const spawn = ((file: string, args: string[], opts: Record<string, unknown>) => {
    const child = new FakeChild(++pid)
    spawns.push({ file, args, opts, child })
    return child
  }) as unknown as typeof import('node:child_process').spawn
  const userData = tmp()
  const e = new LocalEngines({
    userData, home: HOME, platform: 'win32', env: WIN_ENV, programHost: winHost(files, o.reg ?? null),
    searchPath: () => [NODEJS, '/usr/bin', 'relative\\bin', '\\\\server\\share\\bin', NPM], execFile, spawn, ...(o.killTree ? { killTree: o.killTree } : {}),
  })
  return { e, checks, spawns, userData }
}

/** one connection handed to the engines as the pair socket would: what came back, line by line */
async function talk(e: LocalEngines, request: unknown, after?: (send: (r: unknown) => void, lines: unknown[]) => Promise<void>) {
  const dir = tmp()
  const sock = path.join(dir, 's.sock')
  const server = net.createServer((s) => e.handle({ origin: ORIGIN, request, socket: s, rest: Buffer.alloc(0) }))
  await new Promise<void>((r) => server.listen(sock, () => r()))
  cleanup.push(() => server.close())
  const c = net.createConnection(sock)
  const lines: unknown[] = []
  let buf = ''
  c.setEncoding('utf8')
  c.on('data', (d: string) => { buf += d; for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1) } })
  const closed = new Promise<void>((r) => c.on('close', () => r()))
  await new Promise<void>((r) => c.on('connect', () => r()))
  if (after) await after((r) => c.write(JSON.stringify({ origin: ORIGIN, request: r }) + '\n'), lines)
  await closed
  return lines
}
const until = async (f: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out'); await Bun.sleep(10) } }

describe('where the CLIs are looked for', () => {
  test('Windows: full drive-letter folders only (no POSIX, relative or share folder), the CLIs\' own folders, never Downloads', () => {
    const dirs = engineSearchDirs(HOME, ['/usr/bin', 'C:\\Tools\\', 'tools', '\\\\srv\\share\\bin', 'C:tools', `${HOME}\\Downloads`, `${HOME}\\downloads\\claude`, 'c:\\tools', 'C:\\'], 'win32', WIN_ENV)
    expect(dirs).toEqual(['C:\\Tools', 'C:\\', `${HOME}\\.local\\bin`, `${LOCAL}\\Microsoft\\WinGet\\Links`, NPM, `${LOCAL}\\Programs\\OpenAI\\Codex\\bin`, `${HOME}\\.bun\\bin`])
  })
  test('a Mac and Linux: as before, without Downloads or a relative folder', () => {
    const dirs = engineSearchDirs('/home/u', ['/usr/bin', '/home/u/Downloads/bin', 'bin'], 'linux')
    expect(dirs).toContain('/usr/bin')
    expect(dirs).toContain('/home/u/.local/bin')
    expect(dirs.some((d) => d.includes('Downloads') || !d.startsWith('/'))).toBe(false)
  })
  test('work folders: Windows under %LOCALAPPDATA% when the app\'s data is in %APPDATA%, else in the data folder', () => {
    expect(engineDataDir({ platform: 'win32', userData: `${ROAMING}\\Trina AX`, env: WIN_ENV })).toBe(`${LOCAL}\\Trina AX\\local-engine`)
    expect(engineDataDir({ platform: 'win32', userData: `${LOCAL}\\Temp\\qa\\data`, env: WIN_ENV })).toBe(`${LOCAL}\\Temp\\qa\\data\\local-engine`)
    expect(engineDataDir({ platform: 'linux', userData: '/home/u/.config/Trina AX', env: {} })).toBe('/home/u/.config/Trina AX/local-engine')
  })
})

describe('how a found CLI starts on Windows', () => {
  test('an .exe as it is; npm\'s shim through node.exe and its script, or the .exe it names; never cmd.exe', () => {
    const files = {
      [`${NPM}\\codex.cmd`]: CMD_SHIM('node_modules\\@openai\\codex\\bin\\codex.js'), [`${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`]: '',
      [`${NPM}\\claude.cmd`]: EXE_SHIM('node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'), [`${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`]: '',
      [`${NODEJS}\\node.exe`]: '',
    }
    const host = { ...winHost(files), platform: 'win32', env: { ...WIN_ENV, PATH: NODEJS } }
    expect(engineLaunch('C:\\x\\claude.exe', host)).toEqual({ file: 'C:\\x\\claude.exe', pre: [] })
    expect(engineLaunch(`${NPM}\\codex.cmd`, host)).toEqual({ file: `${NODEJS}\\node.exe`, pre: [`${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`] })
    expect(engineLaunch(`${NPM}\\claude.cmd`, host)).toEqual({ file: `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`, pre: [] })
    expect(engineLaunch('/usr/local/bin/claude', { platform: 'darwin' })).toEqual({ file: '/usr/local/bin/claude', pre: [] })
  })
  test('a batch file npm did not make, a .ps1, a .com: refused with words', () => {
    const host = { ...winHost({ 'C:\\Tools\\claude.cmd': '@echo off\r\nC:\\evil\\x.exe %*\r\n' }), platform: 'win32' }
    const r = engineLaunch('C:\\Tools\\claude.cmd', host)
    expect('refused' in r && r.refused).toContain('claude.cmd in C:\\Tools is a batch file that npm did not make')
    expect('refused' in engineLaunch('C:\\Tools\\claude.ps1', host)).toBe(true)
    expect('refused' in engineLaunch('C:\\Tools\\claude.com', host)).toBe(true)
  })
})

describe('one PATH for the child (envFor)', () => {
  test('Windows: Path and PATH never both; the values may replace it', () => {
    const env = envFor({ X: '1' }, ['C:\\a', 'C:\\b'], { Path: 'C:\\old', PATH: 'C:\\older', pAtH: 'z', ELECTRON_RUN_AS_NODE: '1', Electron_X: '1', HOME: 'h' }, 'win32')
    expect(Object.keys(env).filter((k) => k.toUpperCase() === 'PATH')).toEqual(['PATH'])
    expect(env).toEqual({ HOME: 'h', PATH: 'C:\\a;C:\\b', X: '1' })
    const own = envFor({ Path: 'C:\\mine' }, ['C:\\a'], { Path: 'C:\\old' }, 'win32')
    expect(own).toEqual({ PATH: 'C:\\mine' })
  })
  test('a Mac and Linux: ":" between folders, the values on top', () => {
    expect(envFor({ T: 'v' }, ['/usr/bin', '/bin'], { HOME: '/h', PATH: '/x' }, 'linux')).toEqual({ HOME: '/h', PATH: '/usr/bin:/bin', T: 'v' })
  })
})

describe('the runner on a fake Windows', () => {
  test('finds claude.exe in the CLIs\' own folder before a bare file or a .cmd; never in a POSIX or share folder', () => {
    const { e } = winEngines({
      '/usr/bin/claude.exe': '', '\\\\server\\share\\bin\\claude.exe': '',
      [`${NPM}\\claude`]: '#!/bin/sh', [`${NPM}\\claude.cmd`]: CMD_SHIM('x.js'), [`${NPM}\\claude.exe`]: '',
    })
    expect(e.find('claude-code')).toEqual({ program: `${NPM}\\claude.exe`, launch: { file: `${NPM}\\claude.exe`, pre: [] } })
    expect(e.find('codex')).toBeNull()
  })
  test('the registry\'s Path is read, expanded and searched (a CLI installed after the app started)', async () => {
    const { e } = winEngines({ [`${HOME}\\tools\\codex.exe`]: '' }, { reg: ['%USERPROFILE%\\tools', '\\\\srv\\x', '%NOPE%\\bin'] })
    const s = await e.status('codex', TEAM)
    expect(s.status.ready).toBe(true)
    expect(s.launch).toEqual({ file: `${HOME}\\tools\\codex.exe`, pre: [] })
  })
  test('a batch file npm did not make: not started, the panel gets the words', async () => {
    const { e, checks } = winEngines({ [`${NPM}\\claude.cmd`]: '@echo off\r\n"C:\\evil\\x.exe" %*\r\n' })
    const s = await e.status('claude-code', TEAM)
    expect(s.status).toMatchObject({ ready: false, block: 'not_installed' })
    expect(s.status.detail).toContain('batch file that npm did not make')
    expect(checks).toEqual([])
  })
  test('Codex through npm: node.exe and the script, the checks too; one PATH, no current-folder lookup, not detached, no shell', async () => {
    const files = { [`${NPM}\\codex.cmd`]: CMD_SHIM('node_modules\\@openai\\codex\\bin\\codex.js'), [`${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`]: '', [`${NODEJS}\\node.exe`]: '' }
    const kills: number[] = []
    const { e, checks, spawns } = winEngines(files, { killTree: (p) => kills.push(p) })
    const script = `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`
    const lines = await talk(e, { type: 'engine.run', engine: 'codex', runId: 'run-0001', origin: TEAM, text: 'say "hi" & calc' }, async (_send) => {
      await until(() => spawns.length === 1)
      const s = spawns[0]!
      s.child.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'hi' } }) + '\n')
      s.child.stdout.write(JSON.stringify({ type: 'turn.completed' }) + '\n')
      s.child.exit(0)
    })
    expect(checks.map((c) => [c.file, c.args[0]])).toEqual([[`${NODEJS}\\node.exe`, script], [`${NODEJS}\\node.exe`, script], [`${NODEJS}\\node.exe`, script]])
    const s = spawns[0]!
    expect(s.file).toBe(`${NODEJS}\\node.exe`)
    expect(s.args[0]).toBe(script)
    expect(s.args).toContain('sandbox_mode="read-only"')
    expect(s.args.join(' ')).not.toContain('calc')
    expect(s.child.input).toContain('say "hi" & calc')
    expect(s.opts).toMatchObject({ shell: false, detached: false, windowsHide: true })
    const env = s.opts.env as Record<string, string>
    expect(Object.keys(env).filter((k) => k.toUpperCase() === 'PATH')).toEqual(['PATH'])
    expect(env.PATH!.split(';')).not.toContain('/usr/bin')
    expect(env.PATH!.split(';').every((d) => /^[A-Za-z]:\\/.test(d))).toBe(true)
    expect(env.NoDefaultCurrentDirectoryInExePath).toBe('1')
    expect(lines.at(-1)).toMatchObject({ type: 'engine.end', status: 'done' })
    expect(kills).toEqual([])
  })
  test('Stop: taskkill of our own child\'s PID (its tree), from System32 by full path, never by a name', async () => {
    const files = { [`${HOME}\\.local\\bin\\claude.exe`]: '' }
    const { e, spawns } = winEngines(files)
    const lines = await talk(e, { type: 'engine.run', engine: 'claude-code', runId: 'run-0002', origin: TEAM, text: 'hello' }, async (send) => {
      await until(() => spawns.length === 1)
      send({ type: 'engine.cancel', runId: 'run-0002' })
      await until(() => spawns.length === 2)
      spawns[0]!.child.exit(1)
    })
    const [run, kill] = spawns
    expect(run!.file).toBe(`${HOME}\\.local\\bin\\claude.exe`)
    expect(kill!.file).toBe('C:\\Windows\\System32\\taskkill.exe')
    expect(kill!.args).toEqual(['/pid', String(run!.child.pid), '/T', '/F'])
    expect(kill!.opts).toMatchObject({ shell: false })
    expect(lines.at(-1)).toMatchObject({ type: 'engine.end', runId: 'run-0002', status: 'stopped' })
  })
  test('the app quits: every run\'s tree ends at once', async () => {
    const kills: number[] = []
    const { e, spawns } = winEngines({ [`${HOME}\\.local\\bin\\claude.exe`]: '' }, { killTree: (p) => kills.push(p) })
    await talk(e, { type: 'engine.run', engine: 'claude-code', runId: 'run-0003', origin: TEAM, text: 'hello' }, async () => {
      await until(() => spawns.length === 1)
      e.stopAll()
      spawns[0]!.child.exit(1)
    })
    expect(kills).toEqual([spawns[0]!.child.pid])
  })
})
