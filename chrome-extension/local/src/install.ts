// Setting up and removing <app> in Chrome for the person's own AI apps (docs/decisions/20261201-chrome-standalone-
// local-mcp.md, docs/decisions/20261202-chrome-local-installer.md). `install` registers the helper with every
// Chrome-family browser of this OS user (Mac, Linux: its native messaging manifest in each browser's folder; Windows:
// the manifest in our own folder and a per-user registry key per browser pointing at it), adds the MCP server to Claude
// Code, Codex and the Claude app (each only when found, through the app's own command where it has one) and turns every
// profile that has the extension on with no click. `uninstall` removes exactly what it added. One plain line per step;
// nothing needs an administrator.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_LOCAL_HOST, CHROME_LOCAL_MCP_NAME, type LocalAppResult } from '../../../shared/src/chrome-local'
import { CHROME_EXTENSION_IDS } from '../../../shared/src/chrome-native'
import { execSafe, spawnSafe, spawnSyncSafe, windowsRoot, type ChildApi } from './child'
import { browserDataDirs, listProfiles, nativeHostDirs, type ChromeEnv } from '../../../desktop/src/common/chrome-profiles'
import { checklistText, ConnectAll } from './connect-all'
import { liveProfiles } from './peers'
import { installId, ownInstall, privateDir, sysOf, type Paths, type Sys } from './paths'
import { installSkill, removeSkill, skillDir, skillLine, skillOwner, type SkillApp, type SkillResult } from './skill'
import { VERSION } from './version'

export interface InstallDeps {
  paths: Paths
  env: ChromeEnv
  ids: string[]
  home: string
  log: (line: string) => void
  /** run a program with arguments (no shell); true when it exited 0 */
  run?: (file: string, args: string[]) => boolean
  /** where to look for `claude` and `codex` besides PATH */
  extraBin?: string[]
  /** the program file to install (default: this compiled program) */
  self?: string
  /** the registry (Windows; tests give a fake one) */
  reg?: Reg
  /** the system (default: this one; tests of Windows paths run anywhere) */
  sys?: Sys
  /** the version written into the skill (default: this program's) */
  version?: string
}

// ---------------------------------------------------------------- running other programs

/** Windows: a system program by its full path (never one found next to the installer in Downloads, or in the working
 * folder) */
export const systemProgram = (name: 'reg.exe' | 'cmd.exe', env: NodeJS.ProcessEnv = process.env) => path.win32.join(windowsRoot(env), 'System32', name)

/** what an npm `.cmd` shim may be given: plain path characters only. cmd.exe reads `% ! ^ & | < > ( ) "` even with
 * /d /s; anything else is refused and the line to type is shown instead. */
export const CMD_SAFE = /^[\p{L}\p{N} _.:\\/-]+$/u
export const cmdSafe = (args: string[]) => args.every((a) => a.length > 0 && CMD_SAFE.test(a))

/** The command line cmd.exe gets for a `.cmd` shim (null: an argument it could misread) */
export function cmdLine(file: string, args: string[]): string | null {
  if (!cmdSafe([file, ...args])) return null
  return `"${[file, ...args].map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}"`
}

/** Run an AI app's own command (`claude mcp add …`): true when it exited 0. A `.cmd` shim through cmd.exe by its full
 * path; every program with a safe working folder and environment (child.ts: never `node` from Downloads). */
export function runProgram(file: string, args: string[], sys: Sys = sysOf(), via?: ChildApi): boolean {
  try {
    if (sys === 'win32' && /\.(cmd|bat)$/i.test(file)) {
      const line = cmdLine(file, args)
      if (!line) return false
      return spawnSyncSafe(systemProgram('cmd.exe'), ['/d', '/s', '/c', line], { stdio: 'ignore', timeout: 60_000, windowsVerbatimArguments: true }, sys, via).status === 0
    }
    execSafe(file, args, { stdio: 'ignore', timeout: 60_000 }, sys, via)
    return true
  } catch {
    return false
  }
}
const defaultRun = (file: string, args: string[]) => runProgram(file, args)

/** a program on PATH or in the usual install folders (`claude` from its installer is in ~/.local/bin). Only absolute
 * PATH entries: an empty or relative one would mean the working folder (Downloads, for the installer). */
export function findProgram(name: string, d: Pick<InstallDeps, 'home' | 'env' | 'extraBin' | 'sys'>): string | null {
  const sys = d.sys ?? sysOf(d.env.platform)
  const p = sys === 'win32' ? path.win32 : path.posix
  const pathVar = String((sys === 'win32' ? d.env.env.Path ?? d.env.env.PATH : d.env.env.PATH) ?? '')
  const fromPath = pathVar.split(sys === 'win32' ? ';' : ':').map((x) => x.trim().replace(/^"(.*)"$/, '$1')).filter((x) => x && p.isAbsolute(x))
  const usual = sys === 'win32'
    ? [path.join(d.home, '.local', 'bin'), ...(d.env.env.APPDATA ? [path.join(d.env.env.APPDATA, 'npm')] : [])]
    : [p.join(d.home, '.local', 'bin'), p.join(d.home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin']
  const names = sys === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name]
  for (const dir of [...(d.extraBin ?? []), ...fromPath, ...usual]) {
    for (const n of names) {
      const f = path.join(dir, n)
      try {
        const st = fs.statSync(f)
        if (st.isFile() && (sys === 'win32' || st.mode & 0o111)) return f
      } catch { /* not here */ }
    }
  }
  return null
}

// ---------------------------------------------------------------- files

export const hostManifest = (program: string, ids: string[]) => ({
  name: CHROME_LOCAL_HOST,
  description: 'Lets your own AI apps on this computer (Claude Code, Codex, Claude) use this browser profile',
  path: program,
  type: 'stdio',
  allowed_origins: ids.map((id) => `chrome-extension://${id}/`),
})

/** write a file by a temporary file (exclusive create) and a rename: a symlink in its place is replaced, never followed */
function writeFileAtomic(file: string, text: string, mode: number) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(16).slice(2, 8)}.tmp`
  fs.writeFileSync(tmp, text, { mode, flag: 'wx' })
  if (process.platform !== 'win32') fs.chmodSync(tmp, mode)
  fs.renameSync(tmp, file)
}

// ---------------------------------------------------------------- the registry (Windows)

/** The few registry operations setup needs, on HKCU only */
export interface Reg {
  /** a key's value (`name` null: its default value), or null when it is not there */
  get(key: string, name: string | null): string | null
  set(key: string, name: string | null, value: string | number): boolean
  del(key: string): boolean
}

export function systemReg(env: NodeJS.ProcessEnv = process.env): Reg {
  const reg = systemProgram('reg.exe', env)
  const run = (args: string[]) => String(execSafe(reg, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000 }))
  return {
    get(key, name) {
      try {
        const out = run(['query', key, ...(name ? ['/v', name] : ['/ve'])])
        const m = out.split(/\r?\n/).map((l) => l.match(/^\s+(\S.*?)\s{4}(REG_\w+)\s{4}(.*)$/)).find(Boolean)
        return m ? m[3]! : null
      } catch { return null }
    },
    set(key, name, value) {
      try {
        run(['add', key, ...(name ? ['/v', name] : ['/ve']), '/t', typeof value === 'number' ? 'REG_DWORD' : 'REG_SZ', '/d', String(value), '/f'])
        return true
      } catch { return false }
    },
    del(key) {
      try { run(['delete', key, '/f']); return true } catch { return false }
    },
  }
}

/** where each browser looks for per-user helpers on Windows (every profile of that browser) */
export const WINDOWS_HOST_KEYS = {
  chrome: 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts',
  edge: 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts',
  brave: 'HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts',
  // Chromium builds and Chrome for Testing: development runs only (tests)
  chromium: 'HKCU\\Software\\Chromium\\NativeMessagingHosts',
  cft: 'HKCU\\Software\\Google\\Chrome for Testing\\NativeMessagingHosts',
} as const
export const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TrinaAXChrome'

const hostKeys = (dev: boolean) => Object.entries(WINDOWS_HOST_KEYS).filter(([b]) => (b !== 'chromium' && b !== 'cft') || dev).map(([, k]) => `${k}\\${CHROME_LOCAL_HOST}`)
const sameFile = (a: string | null, b: string) => !!a && path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase()

/** The helper's manifest where each browser finds it; the files (and, on Windows, registry keys) written */
export function registerHost(d: Pick<InstallDeps, 'env' | 'ids' | 'paths' | 'reg' | 'sys'>): string[] {
  const text = `${JSON.stringify(hostManifest(d.paths.program, d.ids), null, 2)}\n`
  const sys = d.sys ?? sysOf(d.env.platform)
  if (sys === 'win32') {
    const file = path.join(d.paths.host, `${CHROME_LOCAL_HOST}.json`)
    try {
      privateDir(d.paths.host)
      if (!(fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text)) writeFileAtomic(file, text, 0o644)
    } catch { return [] }
    const reg = d.reg ?? systemReg(d.env.env)
    const done = [file]
    // every browser's key, installed or not: a browser installed later finds the helper with no new setup
    for (const key of hostKeys(fs.existsSync(d.paths.devFlag))) {
      if (sameFile(reg.get(key, null), file) || reg.set(key, null, file)) done.push(key)
    }
    return done
  }
  // a Linux package put the manifests in the browsers' system folders already
  if (d.paths.packaged) return []
  const done: string[] = []
  for (const dir of nativeHostDirs(d.env)) {
    try {
      fs.mkdirSync(dir, { recursive: true })
      const f = path.join(dir, `${CHROME_LOCAL_HOST}.json`)
      if (fs.existsSync(f) && !fs.lstatSync(f).isSymbolicLink() && fs.readFileSync(f, 'utf8') === text) { done.push(f); continue }
      writeFileAtomic(f, text, 0o644)
      done.push(f)
    } catch { /* a folder we may not write: that browser is left out */ }
  }
  return done
}

/** "Trina AX for Chrome" in Settings › Apps (Windows): its uninstall runs this program's uninstall */
export function registerUninstallEntry(d: Pick<InstallDeps, 'paths' | 'env' | 'reg'>, version: string, displayName: string): boolean {
  const reg = d.reg ?? systemReg(d.env.env)
  const ok = [
    reg.set(UNINSTALL_KEY, 'DisplayName', displayName),
    reg.set(UNINSTALL_KEY, 'DisplayVersion', version),
    reg.set(UNINSTALL_KEY, 'Publisher', 'Trina Inc.'),
    reg.set(UNINSTALL_KEY, 'DisplayIcon', d.paths.program),
    reg.set(UNINSTALL_KEY, 'InstallLocation', d.paths.base),
    reg.set(UNINSTALL_KEY, 'UninstallString', `"${d.paths.program}" uninstall --gui`),
    reg.set(UNINSTALL_KEY, 'NoModify', 1),
    reg.set(UNINSTALL_KEY, 'NoRepair', 1),
  ]
  return ok.every(Boolean)
}

// ---------------------------------------------------------------- the Claude app

/** The Claude app's settings files on this system (Linux: none, Anthropic ships no Claude app there). On Windows also
 * the Microsoft Store copy's, which Windows keeps inside the app's package folder. */
export function claudeDesktopConfigs(home: string, sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): string[] {
  if (sys === 'darwin') return [path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')]
  if (sys !== 'win32') return []
  // Windows names (also when a test on another system gives them); the system's own joins for real folders
  const w = process.platform === 'win32' || /^[A-Za-z]:\\/.test(home) ? path.win32 : path
  const appData = env.APPDATA && w.isAbsolute(env.APPDATA) ? env.APPDATA : w.join(home, 'AppData', 'Roaming')
  const local = env.LOCALAPPDATA && w.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : w.join(home, 'AppData', 'Local')
  const out = [w.join(appData, 'Claude', 'claude_desktop_config.json')]
  try {
    for (const n of fs.readdirSync(w.join(local, 'Packages'))) {
      // the Store package of Anthropic's Claude app: Claude_<publisher hash> (13 letters and digits)
      if (/^Claude_[a-z0-9]{13}$/i.test(n)) out.push(w.join(local, 'Packages', n, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'))
    }
  } catch { /* no Store apps */ }
  return out
}
/** our backup's name next to the settings file: never another tool's `.bak` */
export const BACKUP_SUFFIX = '.trina-chrome.bak'
const sameCommand = (a: unknown, b: string, sys: Sys) => typeof a === 'string' && (sys === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)

/** Add (or update) our server in one Claude app settings file, keeping everything else; a 0600 backup first */
export function addToClaudeDesktopFile(file: string, program: string): 'added' | 'absent' | 'unreadable' {
  if (!fs.existsSync(path.dirname(file))) return 'absent'
  let cfg: Record<string, unknown> = {}
  if (fs.existsSync(file)) {
    if (fs.lstatSync(file).isSymbolicLink()) return 'unreadable'
    const raw = fs.readFileSync(file, 'utf8')
    try { cfg = raw.trim() ? JSON.parse(raw) : {} } catch { return 'unreadable' }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return 'unreadable'
    // it may hold other servers' keys: the backup is this user's only, made fresh, and kept only while the change is not
    // known to be good (re-audit 2026-12-03 P3-2: an old copy of the keys outlived their rotation and the uninstall)
    writeFileAtomic(`${file}${BACKUP_SUFFIX}`, raw, 0o600)
  }
  const servers = (cfg.mcpServers && typeof cfg.mcpServers === 'object' ? cfg.mcpServers : {}) as Record<string, unknown>
  cfg.mcpServers = { ...servers, [CHROME_LOCAL_MCP_NAME]: { command: program, args: ['mcp'] } }
  const text = `${JSON.stringify(cfg, null, 2)}\n`
  writeFileAtomic(file, text, 0o600)
  try { if (fs.readFileSync(file, 'utf8') === text) fs.rmSync(`${file}${BACKUP_SUFFIX}`, { force: true }) } catch { /* the backup stays */ }
  return 'added'
}

/** Each of the Claude app's settings files on this system and what happened to it (the log names the files really
 * written: on Windows the Microsoft Store copy's file under Packages, not %APPDATA%, when only that one is there) */
export function addToClaudeDesktopFiles(home: string, program: string, sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): { file: string; result: 'added' | 'absent' | 'unreadable' }[] {
  return claudeDesktopConfigs(home, sys, env).map((file) => ({ file, result: addToClaudeDesktopFile(file, program) }))
}

/** The Claude app's settings on this system: 'added' when any of its files took our server */
export function addToClaudeDesktop(home: string, program: string, sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): 'added' | 'absent' | 'unreadable' {
  const results = addToClaudeDesktopFiles(home, program, sys, env).map((r) => r.result)
  return results.includes('added') ? 'added' : results.includes('unreadable') ? 'unreadable' : 'absent'
}

export function removeFromClaudeDesktop(home: string, program: string, sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): boolean {
  return removeFromClaudeDesktopFiles(home, program, sys, env).length > 0
}

/** Our server out of every Claude app settings file that has it; the files changed */
export function removeFromClaudeDesktopFiles(home: string, program: string, sys: Sys = sysOf(), env: NodeJS.ProcessEnv = process.env): string[] {
  const changed: string[] = []
  for (const file of claudeDesktopConfigs(home, sys, env)) {
    // our backup goes with us (an older version kept one for good)
    try { if (fs.lstatSync(`${file}${BACKUP_SUFFIX}`).isFile()) fs.rmSync(`${file}${BACKUP_SUFFIX}`, { force: true }) } catch { /* none */ }
    try {
      const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, any>
      const ours = cfg?.mcpServers?.[CHROME_LOCAL_MCP_NAME]
      if (!ours || !sameCommand(ours.command, program, sys)) continue
      delete cfg.mcpServers[CHROME_LOCAL_MCP_NAME]
      writeFileAtomic(file, `${JSON.stringify(cfg, null, 2)}\n`, 0o600)
      changed.push(file)
    } catch { /* not there, or not ours */ }
  }
  return changed
}

// ---------------------------------------------------------------- the AI apps

/** The AI apps setup adds itself to; `--only` picks some of them (the others are left as they are). */
export const AI_APPS = ['claude', 'codex', 'claude-desktop'] as const
export type AiApp = typeof AI_APPS[number]
/** `--only=claude,codex` (or `--only claude`): the apps named, or an error line for a name that is not one */
export function parseOnly(v: string | undefined): AiApp[] | string | undefined {
  if (v === undefined) return undefined
  const names = v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
  const bad = names.filter((n) => !(AI_APPS as readonly string[]).includes(n))
  if (!names.length || bad.length) return `--only takes ${AI_APPS.join(', ')} (several with commas), not "${bad.join(', ') || v}".`
  return [...new Set(names)] as AiApp[]
}

/** The settings file each app's own command writes (what setup tells the person it changed). Codex keeps its settings
 * in $CODEX_HOME when that is set (another account's folder, a dev setup), else ~/.codex; Claude Code in
 * $CLAUDE_CONFIG_DIR/.claude.json when that is set, else ~/.claude.json. */
export function codexConfig(d: Pick<InstallDeps, 'home' | 'env' | 'sys'>): { file: string; fromEnv: boolean } {
  const p = (d.sys ?? sysOf(d.env.platform)) === 'win32' ? path.win32 : path.posix
  const dir = String(d.env.env.CODEX_HOME ?? '').trim()
  return dir ? { file: p.join(p.resolve(dir), 'config.toml'), fromEnv: true } : { file: p.join(d.home, '.codex', 'config.toml'), fromEnv: false }
}
export function claudeCodeConfig(d: Pick<InstallDeps, 'home' | 'env' | 'sys'>): { file: string; fromEnv: boolean } {
  const p = (d.sys ?? sysOf(d.env.platform)) === 'win32' ? path.win32 : path.posix
  const dir = String(d.env.env.CLAUDE_CONFIG_DIR ?? '').trim()
  return dir ? { file: p.join(p.resolve(dir), '.claude.json'), fromEnv: true } : { file: p.join(d.home, '.claude.json'), fromEnv: false }
}
const shown = (c: { file: string; fromEnv: boolean }, env: string) => `${c.file}${c.fromEnv ? `, from ${env}` : ''}`

// ---------------------------------------------------------------- what an AI app has under our name

/** The server an AI app has under our name: its command and arguments; null: none; 'unknown': its settings file could
 * not be read (the installer then never removes anything there). Read from the file the app's own command writes
 * (claudeCodeConfig, codexConfig), so setup and uninstall change only an entry that is ours (re-audit 12-04 C-P3-1: a
 * server of the same name another tool added was removed, and a failed add left none). */
export type McpEntry = { command: string; args: string[] } | null | 'unknown'

/** Claude Code's user-scope server of that name in its .claude.json */
export function claudeCodeEntry(file: string, name = CHROME_LOCAL_MCP_NAME): McpEntry {
  let raw: string
  try { raw = fs.readFileSync(file, 'utf8') } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unknown' }
  try {
    const cfg = raw.trim() ? JSON.parse(raw) as { mcpServers?: Record<string, { command?: unknown; args?: unknown }> } : {}
    const e = cfg?.mcpServers?.[name]
    if (!e) return null
    return typeof e.command === 'string' ? { command: e.command, args: Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === 'string') : [] } : 'unknown'
  } catch { return 'unknown' }
}

/** One TOML string value: "basic" (with its escapes) or 'literal'; null for anything else */
function tomlString(v: string): string | null {
  const t = v.trim()
  if (t.startsWith('"')) { try { const m = /^"(?:[^"\\]|\\.)*"/.exec(t); return m ? JSON.parse(m[0]) as string : null } catch { return null } }
  if (t.startsWith("'")) { const m = /^'([^']*)'/.exec(t); return m ? m[1]! : null }
  return null
}

/** Codex's server of that name in its config.toml ([mcp_servers.<name>] or [mcp_servers."<name>"]) */
export function codexEntry(file: string, name = CHROME_LOCAL_MCP_NAME): McpEntry {
  let raw: string
  try { raw = fs.readFileSync(file, 'utf8') } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unknown' }
  const heads = new Set([`[mcp_servers.${name}]`, `[mcp_servers."${name}"]`, `[mcp_servers.'${name}']`])
  const lines = raw.split(/\r?\n/)
  const at = lines.findIndex((l) => heads.has(l.replace(/#.*$/, '').trim()))
  // the name in another TOML form (an inline table under [mcp_servers], dotted keys, a header with spaces): there, but
  // not read; `codex mcp add` would overwrite it (batch 20261204a review of #1043)
  if (at < 0) {
    const n = name.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')
    return new RegExp(`(^|[\\s."'])${n}["']?\\s*[=.\\]]`, 'm').test(raw) ? 'unknown' : null
  }
  let command: string | null = null
  let args: string[] = []
  for (const l of lines.slice(at + 1)) {
    const t = l.trim()
    if (t.startsWith('[')) break
    const m = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(t)
    if (!m) continue
    if (m[1] === 'command') command = tomlString(m[2]!)
    else if (m[1] === 'args') {
      // a list over several lines is not read: the entry is 'unknown' (never removed, never put back half)
      if (!/^\[.*\]/.test(m[2]!.trim())) return 'unknown'
      const list = /^\[(.*)\]/.exec(m[2]!.trim())?.[1] ?? ''
      args = (list.match(/"(?:[^"\\]|\\.)*"|'[^']*'/g) ?? []).map((x) => tomlString(x) ?? '').filter(Boolean)
    }
  }
  return command === null ? 'unknown' : { command, args }
}

/** An entry this installer added: our program (this one, or an earlier one in our own folder) */
export function ourEntry(e: McpEntry, paths: Pick<Paths, 'program' | 'base'>, sys: Sys): boolean {
  if (!e || e === 'unknown') return false
  const p = sys === 'win32' ? path.win32 : path.posix
  if (sameCommand(e.command, paths.program, sys)) return true
  if (!p.isAbsolute(e.command)) return false
  // our program wherever an earlier install put it (a package's folder, an older own folder): its name and our one
  // argument
  const base = p.basename(e.command).toLowerCase()
  if ((base === 'trina-chrome' || base === 'trina-chrome.exe') && e.args.length === 1 && e.args[0] === 'mcp') return true
  const rel = p.relative(p.resolve(paths.base), p.resolve(e.command))
  return !!rel && !rel.startsWith('..') && !p.isAbsolute(rel)
}

const entryOf = (app: 'claude' | 'codex', d: Pick<InstallDeps, 'home' | 'env' | 'sys'>): McpEntry =>
  app === 'claude' ? claudeCodeEntry(claudeCodeConfig(d).file) : codexEntry(codexConfig(d).file)
const addArgs = (app: 'claude' | 'codex', command: string, args: string[]) =>
  app === 'claude' ? ['mcp', 'add', '--scope', 'user', CHROME_LOCAL_MCP_NAME, '--', command, ...args] : ['mcp', 'add', CHROME_LOCAL_MCP_NAME, '--', command, ...args]
const removeArgs = (app: 'claude' | 'codex') => (app === 'claude' ? ['mcp', 'remove', '--scope', 'user', CHROME_LOCAL_MCP_NAME] : ['mcp', 'remove', CHROME_LOCAL_MCP_NAME])

/** the line to type when an app's own command did not work */
const typeLine = (app: 'claude' | 'codex', program: string) => (app === 'claude' ? `claude mcp add --scope user ${CHROME_LOCAL_MCP_NAME} -- "${program}" mcp` : `codex mcp add ${CHROME_LOCAL_MCP_NAME} -- "${program}" mcp`)

/** This person's AI apps were set up (by setup, the installer or the extension's request): kept in state.json */
export function appsSetUp(p: Paths): boolean {
  try { return (JSON.parse(fs.readFileSync(p.state, 'utf8')) as { apps?: unknown }).apps === true } catch { return false }
}
/** what the last setup of the AI apps found (none: not set up, or an older setup) */
export function lastApps(p: Paths): LocalAppResult[] | undefined {
  try {
    const r = (JSON.parse(fs.readFileSync(p.state, 'utf8')) as { results?: unknown }).results
    return Array.isArray(r) ? r.filter((x): x is LocalAppResult => !!x && typeof x === 'object' && ['claude', 'codex', 'claude-desktop'].includes((x as LocalAppResult).app) && ['added', 'absent', 'failed'].includes((x as LocalAppResult).state)).slice(0, 10).map((x) => ({ app: x.app, state: x.state })) : undefined
  } catch { return undefined }
}
/** the person asked for no skill (`install --no-skill`): a later Set up again does not add it either, until an install
 * from a terminal without the flag */
export function skillRefused(p: Paths): boolean {
  try { return (JSON.parse(fs.readFileSync(p.state, 'utf8')) as { skill?: unknown }).skill === false } catch { return false }
}
/** the skill folders setups wrote (uninstall removes exactly these too, whatever CLAUDE_CONFIG_DIR it runs with) */
export function skillDirsWritten(p: Paths): string[] {
  try { const v = (JSON.parse(fs.readFileSync(p.state, 'utf8')) as { skillDirs?: unknown }).skillDirs; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 10) : [] } catch { return [] }
}
function markAppsSetUp(p: Paths, results: LocalAppResult[], skill: boolean, dirs: string[]) {
  const skillDirs = [...new Set([...skillDirsWritten(p), ...dirs])].slice(0, 10)
  try { privateDir(p.base); writeFileAtomic(p.state, `${JSON.stringify({ apps: true, at: new Date().toISOString(), results: results.map((r) => ({ app: r.app, state: r.state })), ...(skill ? {} : { skill: false }), ...(skillDirs.length ? { skillDirs } : {}) })}\n`, 0o600) } catch { /* said next time */ }
}

/** The skill for each app whose MCP server was just added (docs/decisions/20261206-chrome-agent-skill.md) */
export function setupSkills(d: Pick<InstallDeps, 'home' | 'env' | 'sys' | 'version' | 'log'>, apps: SkillApp[]): SkillResult[] {
  const sys = d.sys ?? sysOf(d.env.platform)
  return apps.map((app) => {
    const dir = skillDir(app, d.home, d.env.env, sys)
    const r: SkillResult = { app, dir, state: installSkill(app, dir, d.version ?? VERSION) }
    const line = skillLine(r)
    if (line) d.log(line)
    return r
  })
}

/** Add the MCP server to this person's AI apps (the ones found; `only` some). One result per app, and the lines. */
export async function setupApps(d: InstallDeps, only?: AiApp[], o: { skill?: boolean } = {}): Promise<LocalAppResult[]> {
  return (await setupAppsDetailed(d, only, o)).apps
}

/** setupApps, and the skill of each app it set up (`skill` false: none; unset: as the person last chose) */
export async function setupAppsDetailed(d: InstallDeps, only?: AiApp[], o: { skill?: boolean } = {}): Promise<{ apps: LocalAppResult[]; skills: SkillResult[] }> {
  const run = d.run ?? defaultRun
  const sys = d.sys ?? sysOf(d.env.platform)
  const program = d.paths.program
  const want = (app: AiApp) => !only || only.includes(app)
  const out: LocalAppResult[] = []
  for (const app of ['claude', 'codex'] as const) {
    if (!want(app)) continue
    const bin = findProgram(app, d)
    if (!bin) { out.push({ app, state: 'absent' }); continue }
    const file = app === 'claude' ? claudeCodeConfig(d) : codexConfig(d)
    const name = app === 'claude' ? 'Claude Code' : 'Codex'
    // only an entry of ours is replaced; another tool's server under the same name is left as it is (re-audit 12-04
    // C-P3-1), and ours comes back when the new one could not be added
    const before = entryOf(app, d)
    if (before && before !== 'unknown' && !ourEntry(before, d.paths, sys)) {
      out.push({ app, state: 'failed', file: file.file })
      d.log(`! ${name} already has another server named "${CHROME_LOCAL_MCP_NAME}" (${before.command}); it was left as it is. To use this one instead, remove that one first, then type: ${typeLine(app, program)}`)
      continue
    }
    // Codex's add overwrites a server of the same name (Claude Code's refuses): one it could not read stays as it is
    if (before === 'unknown' && app === 'codex') {
      out.push({ app, state: 'failed', file: file.file })
      d.log(`! Could not add it to ${name}: its settings (${file.file}) could not be read, so a "${CHROME_LOCAL_MCP_NAME}" entry there was left as it is. Check it, then type: ${typeLine(app, program)}`)
      continue
    }
    const prev = before && before !== 'unknown' ? before : null
    if (prev) run(bin, removeArgs(app))
    const ok = run(bin, addArgs(app, program, ['mcp']))
    if (ok) { out.push({ app, state: 'added', file: file.file }); d.log(`✓ Added to ${name} (${shown(file, app === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME')})`) }
    else {
      // the one we removed goes back as it was
      const back = !!prev && entryOf(app, d) === null && run(bin, addArgs(app, prev.command, prev.args))
      out.push({ app, state: 'failed' })
      d.log(before === 'unknown'
        ? `! Could not add it to ${name}: its settings (${file.file}) could not be read, so a "${CHROME_LOCAL_MCP_NAME}" entry there was left as it is. Check it, then type: ${typeLine(app, program)}`
        : `! Could not add it to ${name}${back ? ' (the earlier setup was put back)' : ''}. Type: ${typeLine(app, program)}`)
    }
  }
  if (want('claude-desktop')) {
    const rs = addToClaudeDesktopFiles(d.home, program, sys, d.env.env)
    const added = rs.filter((r) => r.result === 'added').map((r) => r.file)
    const unreadable = rs.filter((r) => r.result === 'unreadable').map((r) => r.file)
    // each file named as it was written (the Store app's own file is not %APPDATA%'s)
    for (const f of added) d.log(`✓ Added to the Claude app (${f})`)
    for (const f of unreadable) d.log(`! The Claude app's settings file (${f}) could not be read; it was left as it is.`)
    if (added.length) out.push({ app: 'claude-desktop', state: 'added', file: added[0]! })
    else if (unreadable.length) out.push({ app: 'claude-desktop', state: 'failed', file: unreadable[0]! })
    else out.push({ app: 'claude-desktop', state: 'absent' })
  }
  const skill = o.skill ?? !skillRefused(d.paths)
  const skills = skill ? setupSkills({ ...d, sys }, out.filter((a): a is LocalAppResult & { app: SkillApp } => a.state === 'added' && (a.app === 'claude' || a.app === 'codex')).map((a) => a.app)) : []
  // --no-skill where an earlier setup wrote one: ours and unchanged goes (an edited one stays the person's)
  if (!skill) for (const app of ['claude', 'codex'] as const) {
    const dir = skillDir(app, d.home, d.env.env, sys)
    const line = skillLine({ app, dir, state: removeSkill(dir) })
    if (line) d.log(line)
  }
  markAppsSetUp(d.paths, out, skill, skills.filter((s) => s.state === 'added' || s.state === 'current').map((s) => s.dir))
  return { apps: out, skills }
}

// ---------------------------------------------------------------- the program file

/** Put the program in its folder. On Windows a running copy (Chrome's helper, an AI app's session) cannot be
 * overwritten: it is renamed to `.old` first (a running program may be renamed) and removed by a later start. */
export function placeProgram(self: string, program: string, sys: Sys = sysOf()): void {
  if (path.resolve(self) === path.resolve(program)) return
  const tmp = `${program}.${process.pid}.tmp`
  fs.copyFileSync(self, tmp)
  if (sys === 'win32') {
    // the "downloaded from the internet" mark the copy took along
    try { fs.unlinkSync(`${tmp}:Zone.Identifier`) } catch { /* none */ }
    if (fs.existsSync(program)) {
      const old = `${program}.${Date.now()}.old`
      try { fs.renameSync(program, old) } catch { /* not running: the rename below replaces it */ }
    }
  } else {
    fs.chmodSync(tmp, 0o755)
    // a Mac: the copy out of the downloaded app keeps its own Developer ID signature; only the quarantine mark goes
    if (sys === 'darwin') try { execSafe('/usr/bin/xattr', ['-d', 'com.apple.quarantine', tmp], { stdio: 'ignore' }) } catch { /* none */ }
  }
  fs.renameSync(tmp, program)
}

/** the `.old` copies a Windows update left behind (removed when nothing runs them any more) */
export function removeOldCopies(bin: string): void {
  sweepRemoved()
  try { for (const n of fs.readdirSync(bin)) if (/\.old$/.test(n)) try { fs.unlinkSync(path.join(bin, n)) } catch { /* still running */ } } catch { /* no folder */ }
}

// ---------------------------------------------------------------- install, uninstall, status

/** profiles: `installed` opens each profile that has the extension so it turns on (the setup command), `all` also opens
 * the store page where it is missing, `check` opens nothing (the double-click installer: each profile turns itself on,
 * docs/decisions/20261204-chrome-profile-auto-on.md) and only looks whether one has the extension, `none` neither */
export interface InstallOptions { profiles: 'installed' | 'all' | 'check' | 'none'; dryRun?: boolean; dev?: boolean; connectWaitMs?: number; only?: AiApp[]; version?: string; appName?: string; /** false: no skill (`--no-skill`), and an existing one of ours goes; true: the skill again (an install from a terminal);
 * unset: as the person last chose (the installer window, Set up again) */ skill?: boolean }

export interface InstallResult {
  ok: boolean
  /** no Chrome, Edge or Brave was found */
  noBrowser: boolean
  /** no profile has the extension yet (only when profiles were looked at) */
  noExtension: boolean
  apps: LocalAppResult[]
  /** the skill of each app set up (docs/decisions/20261206-chrome-agent-skill.md) */
  skills: SkillResult[]
}

/**
 * Sets everything up and says, per step, which file it changed. ok false (the setup command exits 1): nothing for the
 * AI app to reach, because no Chrome, Edge or Brave is here, or (when profiles were looked at) no profile has the
 * extension.
 */
export async function installDetailed(d: InstallDeps, o: InstallOptions): Promise<InstallResult> {
  const sys = d.sys ?? sysOf(d.env.platform)
  const program = d.paths.program
  const want = (app: AiApp) => !o.only || o.only.includes(app)
  if (o.dryRun) {
    d.log(`Would put the program at ${program}`)
    if (sys === 'win32') {
      d.log(`Would write the helper's manifest in ${d.paths.host}`)
      for (const k of hostKeys(!!o.dev)) d.log(`Would point ${k} at it`)
      d.log(`Would list it in Settings › Apps (${UNINSTALL_KEY})`)
    } else for (const dir of nativeHostDirs(d.env)) d.log(`Would register the helper in ${dir}`)
    if (want('claude') && findProgram('claude', d)) d.log(`Would add "${CHROME_LOCAL_MCP_NAME}" to Claude Code (claude mcp add --scope user: ${shown(claudeCodeConfig(d), 'CLAUDE_CONFIG_DIR')})`)
    if (want('codex') && findProgram('codex', d)) d.log(`Would add "${CHROME_LOCAL_MCP_NAME}" to Codex (codex mcp add: ${shown(codexConfig(d), 'CODEX_HOME')})`)
    if (want('claude-desktop')) for (const f of claudeDesktopConfigs(d.home, sys, d.env.env)) if (fs.existsSync(path.dirname(f))) d.log(`Would add it to the Claude app (${f}, a backup first)`)
    if (o.skill !== false) {
      for (const app of ['claude', 'codex'] as const) {
        if (!want(app) || !findProgram(app, d)) continue
        const dir = skillDir(app, d.home, d.env.env, sys)
        const owner = skillOwner(dir).owner
        d.log(owner === 'theirs' || owner === 'changed' ? `Would leave ${dir} as it is (yours, or changed since setup)` : `Would add the skill "trina-chrome" for ${app === 'claude' ? 'Claude Code' : 'Codex'} (${dir})`)
      }
    }
    d.log('Would turn on every browser profile that has the extension')
    return { ok: true, noBrowser: false, noExtension: false, apps: [], skills: [] }
  }
  privateDir(d.paths.base)
  // this installation's id (kept over an update; a new one after Remove): profiles drop grants of an earlier one
  installId(d.paths)
  if (!d.paths.packaged) {
    privateDir(d.paths.bin)
    if (d.self) placeProgram(d.self, program, sys)
    removeOldCopies(d.paths.bin)
  }
  // the public dev id only while the last install asked for it: a normal install turns it off again (re-audit
  // 2026-12-03 P3-3), and the helper's manifest is written without it
  if (o.dev) fs.writeFileSync(d.paths.devFlag, 'the public development extension id is allowed\n', { mode: 0o600 })
  else fs.rmSync(d.paths.devFlag, { force: true })
  if (!o.dev) d = { ...d, ids: d.ids.filter((id) => id !== CHROME_EXTENSION_IDS.dev) }
  d.log(`✓ Program in ${program}`)
  const files = registerHost({ ...d, sys })
  const browsers = Object.values(browserDataDirs(d.env).dirs).filter((x) => !!x && fs.existsSync(x)).length
  if (files.length) d.log(`✓ Registered with your browsers:\n${files.map((f) => `  ${f}`).join('\n')}`)
  if (sys === 'win32' && o.version) registerUninstallEntry(d, o.version, o.appName ?? 'Trina AX in Chrome')
  const noBrowser = sys === 'win32' ? browsers === 0 : !files.length && !d.paths.packaged
  if (noBrowser) d.log('! No Chrome, Edge or Brave was found.')
  const { apps, skills } = await setupAppsDetailed(d, o.only, o.skill === undefined ? {} : { skill: o.skill })
  if (!apps.some((a) => a.state === 'added' || a.state === 'failed')) {
    d.log(o.only ? `! ${o.only.map((a) => ({ claude: 'Claude Code', codex: 'Codex', 'claude-desktop': 'The Claude app' })[a]).join(' or ')} was not found. Install ${o.only.length > 1 ? 'one' : 'it'}, then run this again.`
      : '! Claude Code, Codex or the Claude app was not found. Install one, then press Set up again in the extension (or run this again).')
  }
  let noExtension = false
  if (!noBrowser && o.profiles === 'check') {
    // no window comes to the front: each profile with the extension turns itself on (at once in the one whose guide page
    // started this, within a minute in the others, or when they open)
    const found = listProfiles(d.env, d.ids)
    noExtension = found.length > 0 && !found.some((p) => p.installed)
  } else if (!noBrowser && o.profiles !== 'none') {
    const job = new ConnectAll({ env: d.env, ids: d.ids, live: () => liveProfiles(d.paths.run) }, { stores: o.profiles === 'all' })
    const rows = await job.run(o.connectWaitMs ?? 40_000)
    if (rows.length) d.log(`Browser profiles:\n${checklistText(rows)}`)
    const missing = rows.filter((r) => r.state === 'install').length
    noExtension = missing === rows.length
    if (missing && !noExtension && o.profiles !== 'all') d.log(`${missing} profile(s) do not have the extension. To add it there too: "${program}" connect --all`)
  }
  if (noBrowser) {
    d.log('Not finished: install Chrome (or Edge or Brave) and the Trina AX extension in it, then run this again.')
    return { ok: false, noBrowser, noExtension, apps, skills }
  }
  if (noExtension) {
    d.log('Not finished: no browser profile has the Trina AX extension yet. Add the extension in Chrome, then run this again.')
    return { ok: false, noBrowser, noExtension, apps, skills }
  }
  d.log(`Done. Quit your AI app completely${sys === 'darwin' ? ' (⌘Q)' : ''} and open it again.`)
  return { ok: true, noBrowser, noExtension, apps, skills }
}

export async function install(d: InstallDeps, o: InstallOptions): Promise<boolean> {
  return (await installDetailed(d, o)).ok
}

export function uninstall(d: InstallDeps): void {
  const run = d.run ?? defaultRun
  const sys = d.sys ?? sysOf(d.env.platform)
  if (sys === 'win32') {
    const reg = d.reg ?? systemReg(d.env.env)
    const file = path.join(d.paths.host, `${CHROME_LOCAL_HOST}.json`)
    // registry first (a key only when it points at our manifest), then the files
    for (const key of hostKeys(true)) if (sameFile(reg.get(key, null), file) && reg.del(key)) d.log(`✓ Removed ${key}`)
    if (sameFile(reg.get(UNINSTALL_KEY, 'InstallLocation'), d.paths.base) && reg.del(UNINSTALL_KEY)) d.log('✓ Removed from Settings › Apps')
  } else if (!d.paths.packaged) {
    for (const dir of nativeHostDirs(d.env)) {
      const f = path.join(dir, `${CHROME_LOCAL_HOST}.json`)
      try {
        const m = JSON.parse(fs.readFileSync(f, 'utf8')) as { path?: string }
        if (m.path !== d.paths.program) continue
        fs.unlinkSync(f)
        d.log(`✓ Removed ${f}`)
      } catch { /* not there, or not ours */ }
    }
  }
  // only our own entry: another tool's server of the same name stays (re-audit 12-04 C-P3-1). A copy run from another
  // folder (not the person's own install) removes only an entry that is exactly itself, never their real one
  const mine = ownInstall(d.paths, d.home, sys, d.env.env)
  const ours = (e: McpEntry) => (mine ? ourEntry(e, d.paths, sys) : !!e && e !== 'unknown' && sameCommand(e.command, d.paths.program, sys))
  const claude = findProgram('claude', d)
  if (claude && ours(entryOf('claude', d)) && run(claude, removeArgs('claude'))) d.log(`✓ Removed from Claude Code (${shown(claudeCodeConfig(d), 'CLAUDE_CONFIG_DIR')})`)
  const codex = findProgram('codex', d)
  if (codex && ours(entryOf('codex', d)) && run(codex, removeArgs('codex'))) d.log(`✓ Removed from Codex (${shown(codexConfig(d), 'CODEX_HOME')})`)
  for (const f of removeFromClaudeDesktopFiles(d.home, d.paths.program, sys, d.env.env)) d.log(`✓ Removed from the Claude app (${f})`)
  // the skills: only ours and unchanged (one the person edited stays, and the log names it); the folders setups wrote
  // and the ones this environment names
  const written = skillDirsWritten(d.paths)
  for (const app of ['claude', 'codex'] as const) {
    const here = skillDir(app, d.home, d.env.env, sys)
    // a copy: only the folders its own setups recorded, not the person's skill
    const dirs = [...(mine ? [here] : []), ...written.filter((w) => w !== here && path.basename(w) === 'trina-chrome' && (app === 'codex' ? /[\\/]\.agents[\\/]skills[\\/]trina-chrome$/.test(w) : !/[\\/]\.agents[\\/]/.test(w)))]
    for (const dir of dirs) {
      const line = skillLine({ app, dir, state: removeSkill(dir) })
      if (line) d.log(line)
    }
  }
  removeOwnFolder(d, sys)
  d.log(d.paths.packaged ? 'Done. Remove the package "trina-chrome" in your Software app to remove the program too.' : 'Done. You can remove the extension in chrome://extensions.')
}

/** a moved-aside copy of the program on Windows (a running one cannot be deleted, only renamed) */
export const REMOVED_PREFIX = 'trina-chrome-removed-'

/** Windows: delete a file once the program running from it has ended: a small hidden cmd.exe that tries every 10 s for
 * 15 minutes (only a path of plain characters; nothing else goes into its command line). A copy Chrome keeps running
 * longer is swept by the program's next start (sweepRemoved), or by Windows' clean-up of the temporary folder. */
export function deleteAfterExit(file: string): void {
  if (process.platform !== 'win32' || !cmdSafe([file]) || !path.win32.basename(file).startsWith(REMOVED_PREFIX)) return
  laterWindows(`del /f /q "${file}"`, file)
}

/** Windows: remove our folder once nothing works in it any more (Chrome starts the helper through cmd.exe, whose
 * working folder is bin until the helper ends) */
export function removeFolderLater(base: string): void {
  if (process.platform !== 'win32' || !cmdSafe([base]) || path.win32.basename(base).toLowerCase() !== 'trina-chrome') return
  laterWindows(`rd /s /q "${base}"`, base)
}

/** The command line for laterWindows: a hidden cmd.exe hands the loop to a second one with `start "" /b`. That one
 * shares the first one's hidden console and is not in this program's job (it outlives us), and the pings it starts
 * inherit that console. The old way (one detached cmd.exe) had no console at all, so each ping opened a visible console
 * window for 11 s during the uninstall. What the outer cmd.exe would read itself is escaped; the paths were checked by
 * cmdSafe (letters, digits, spaces, `_ . : \\ / -` only). */
export function laterWindowsLine(command: string, target: string): string {
  const loop = `for /l %i in (1,1,90) do (ping -n 11 127.0.0.1 >nul & ${command} 2>nul & if not exist "${target}" exit /b 0)`
  return `start "" /b ${systemProgram('cmd.exe')} /d /c ${loop.replace(/[&()<>|^]/g, (c) => `^${c}`)}`
}

/** a hidden cmd.exe, outside our folder, that runs one command every 10 s until its target is gone (15 minutes at most) */
function laterWindows(command: string, target: string) {
  try {
    spawnSafe(systemProgram('cmd.exe'), ['/d', '/c', laterWindowsLine(command, target)], { stdio: 'ignore', windowsVerbatimArguments: true }, 'win32').unref()
  } catch { /* left: removed by hand or a later setup */ }
}

/** the moved-aside copies an earlier uninstall left in the temporary folder (the ones no program runs from any more) */
export function sweepRemoved(env: NodeJS.ProcessEnv = process.env): void {
  if (process.platform !== 'win32') return
  const tmp = env.TEMP && path.win32.isAbsolute(env.TEMP) ? env.TEMP : os.tmpdir()
  try { for (const n of fs.readdirSync(tmp)) if (n.startsWith(REMOVED_PREFIX)) try { fs.unlinkSync(path.join(tmp, n)) } catch { /* still running */ } } catch { /* no folder */ }
}

/** our own folder, by its absolute path and name only, never through a link. On Windows a running program (this one,
 * or Chrome's helper, whose working folder is bin) cannot be deleted: it is moved to the temporary folder, deleted once
 * it ends (deleteAfterExit, here and when a helper ends), and the folder goes then. */
function removeOwnFolder(d: InstallDeps, sys: Sys) {
  const base = d.paths.base
  const p = sys === 'win32' ? path.win32 : path.posix
  const ours = p.isAbsolute(base) && (sys === 'win32' ? p.basename(base).toLowerCase() === 'trina-chrome' : p.basename(base) === '.trina-chrome')
  if (!ours || !fs.existsSync(base) || fs.lstatSync(base).isSymbolicLink()) return
  // never from inside the folder being removed
  leaveFolder(base)
  if (sys === 'win32') {
    const tmp = d.env.env.TEMP && p.isAbsolute(d.env.env.TEMP) ? d.env.env.TEMP : os.tmpdir()
    try {
      for (const n of fs.readdirSync(d.paths.bin)) {
        const f = path.join(d.paths.bin, n)
        try { fs.unlinkSync(f) } catch {
          const moved = path.join(tmp, `${REMOVED_PREFIX}${Date.now()}-${n}`)
          try { fs.renameSync(f, moved); deleteAfterExit(moved) } catch { /* left */ }
        }
      }
    } catch { /* no bin */ }
  }
  try {
    fs.rmSync(base, { recursive: true, force: true })
    d.log(`✓ Removed ${base}`)
  } catch {
    if (sys === 'win32') removeFolderLater(base)
    d.log(`✓ Removed what is not in use; ${base} goes as soon as Chrome lets go of it.`)
  }
}

/** step out of a folder about to be removed (only when the working folder is in it) */
function leaveFolder(base: string) {
  const rel = path.relative(base, process.cwd())
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) try { process.chdir(os.tmpdir()) } catch { /* stays */ }
}

/** A helper ending on Windows after an uninstall: what is left of the folder goes (its own moved-aside file is deleted
 * by the cmd.exe the uninstall started) */
export function cleanUpAfterUninstall(p: Paths): void {
  if (process.platform !== 'win32') return
  if (fs.existsSync(p.program) || path.win32.basename(p.base).toLowerCase() !== 'trina-chrome') return
  leaveFolder(p.base)
  try { fs.rmSync(p.base, { recursive: true, force: true }) } catch { removeFolderLater(p.base) }
}

export function status(d: InstallDeps): void {
  const sys = d.sys ?? sysOf(d.env.platform)
  d.log(`Program: ${fs.existsSync(d.paths.program) ? d.paths.program : 'not installed'}`)
  if (sys === 'win32') {
    const reg = d.reg ?? systemReg(d.env.env)
    for (const key of hostKeys(fs.existsSync(d.paths.devFlag))) d.log(`${key}: ${reg.get(key, null) ?? 'not registered'}`)
  } else for (const dir of nativeHostDirs(d.env)) d.log(`Helper in ${dir}: ${fs.existsSync(path.join(dir, `${CHROME_LOCAL_HOST}.json`)) ? 'registered' : 'not registered'}`)
  d.log(`AI apps set up for this person: ${appsSetUp(d.paths) ? 'yes' : 'no'}`)
  for (const app of ['claude', 'codex'] as const) {
    const dir = skillDir(app, d.home, d.env.env, sys)
    const owner = skillOwner(dir).owner
    d.log(`Skill for ${app === 'claude' ? 'Claude Code' : 'Codex'}: ${owner === 'ours' ? 'installed' : owner === 'none' ? 'not installed' : 'yours (left as it is)'} (${dir})`)
  }
  for (const p of listProfiles(d.env, d.ids)) d.log(`Profile ${p.name || p.email || p.dir} (${p.browser}): ${p.installed ? 'extension installed' : 'no extension'}`)
}
