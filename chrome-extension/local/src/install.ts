// Setting up and removing <app> in Chrome for the person's own AI apps (docs/decisions/20261201-chrome-standalone-
// local-mcp.md). `install` registers the helper with every Chrome-family browser of this OS user (its native messaging
// manifest: our extension ids only), adds the MCP server to Claude Code, Codex and the Claude desktop app (each only
// when found, through the app's own command where it has one) and turns every profile that has the extension on with no
// click. `uninstall` removes exactly what it added. One plain line per step; nothing needs sudo.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { CHROME_LOCAL_HOST, CHROME_LOCAL_MCP_NAME } from '../../../shared/src/chrome-local'
import { listProfiles, nativeHostDirs, type ChromeEnv } from '../../../desktop/src/common/chrome-profiles'
import { checklistText, ConnectAll } from './connect-all'
import { liveProfiles } from './peers'
import { privateDir, type Paths } from './paths'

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
}

export const hostManifest = (program: string, ids: string[]) => ({
  name: CHROME_LOCAL_HOST,
  description: 'Lets your own AI apps on this computer (Claude Code, Codex, Claude) use this browser profile',
  path: program,
  type: 'stdio',
  allowed_origins: ids.map((id) => `chrome-extension://${id}/`),
})

const defaultRun = (file: string, args: string[]) => {
  try { execFileSync(file, args, { stdio: 'ignore', timeout: 60_000 }); return true } catch { return false }
}

/** a program on PATH or in the usual install folders (`claude` from its installer is in ~/.local/bin) */
export function findProgram(name: string, d: Pick<InstallDeps, 'home' | 'env' | 'extraBin'>): string | null {
  const dirs = [...(d.extraBin ?? []), ...String(d.env.env.PATH ?? '').split(':').filter(Boolean), path.join(d.home, '.local', 'bin'), path.join(d.home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin']
  for (const dir of dirs) {
    const f = path.join(dir, name)
    try { if (fs.statSync(f).isFile() && (fs.statSync(f).mode & 0o111)) return f } catch { /* not here */ }
  }
  return null
}

/** write a file by a temporary file and a rename: a symlink in its place is replaced, never followed */
function writeFileAtomic(file: string, text: string, mode: number) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text, { mode })
  fs.chmodSync(tmp, mode)
  fs.renameSync(tmp, file)
}

/** The helper's manifest in each browser's per-user folder (browsers present only); the files written */
export function registerHost(d: Pick<InstallDeps, 'env' | 'ids' | 'paths'>): string[] {
  const text = `${JSON.stringify(hostManifest(d.paths.program, d.ids), null, 2)}\n`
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

const claudeDesktopConfig = (home: string) => path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')

/** Add (or update) our server in the Claude desktop app's settings, keeping everything else; a 0600 backup first */
export function addToClaudeDesktop(home: string, program: string): 'added' | 'absent' | 'unreadable' {
  const file = claudeDesktopConfig(home)
  if (!fs.existsSync(path.dirname(file))) return 'absent'
  let cfg: Record<string, unknown> = {}
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8')
    try { cfg = raw.trim() ? JSON.parse(raw) : {} } catch { return 'unreadable' }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return 'unreadable'
    // it may hold other servers' keys: the backup is this user's only; the first one is kept (the settings before us)
    if (!fs.existsSync(`${file}.bak`)) writeFileAtomic(`${file}.bak`, raw, 0o600)
  }
  const servers = (cfg.mcpServers && typeof cfg.mcpServers === 'object' ? cfg.mcpServers : {}) as Record<string, unknown>
  cfg.mcpServers = { ...servers, [CHROME_LOCAL_MCP_NAME]: { command: program, args: ['mcp'] } }
  writeFileAtomic(file, `${JSON.stringify(cfg, null, 2)}\n`, 0o600)
  return 'added'
}

export function removeFromClaudeDesktop(home: string, program: string): boolean {
  const file = claudeDesktopConfig(home)
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, any>
    const ours = cfg?.mcpServers?.[CHROME_LOCAL_MCP_NAME]
    if (!ours || ours.command !== program) return false
    delete cfg.mcpServers[CHROME_LOCAL_MCP_NAME]
    writeFileAtomic(file, `${JSON.stringify(cfg, null, 2)}\n`, 0o600)
    return true
  } catch {
    return false
  }
}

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
export function codexConfig(d: Pick<InstallDeps, 'home' | 'env'>): { file: string; fromEnv: boolean } {
  const dir = String(d.env.env.CODEX_HOME ?? '').trim()
  return dir ? { file: path.join(path.resolve(dir), 'config.toml'), fromEnv: true } : { file: path.join(d.home, '.codex', 'config.toml'), fromEnv: false }
}
export function claudeCodeConfig(d: Pick<InstallDeps, 'home' | 'env'>): { file: string; fromEnv: boolean } {
  const dir = String(d.env.env.CLAUDE_CONFIG_DIR ?? '').trim()
  return dir ? { file: path.join(path.resolve(dir), '.claude.json'), fromEnv: true } : { file: path.join(d.home, '.claude.json'), fromEnv: false }
}
const shown = (c: { file: string; fromEnv: boolean }, env: string) => `${c.file}${c.fromEnv ? `, from ${env}` : ''}`

export interface InstallOptions { profiles: 'installed' | 'all' | 'none'; dryRun?: boolean; dev?: boolean; connectWaitMs?: number; only?: AiApp[] }

/**
 * Sets everything up and says, per step, which file it changed. false (the setup exits 1): nothing for the AI app to
 * reach, because no Chrome, Edge or Brave is here, or (when profiles were looked at) no profile has the extension.
 */
export async function install(d: InstallDeps, o: InstallOptions): Promise<boolean> {
  const run = d.run ?? defaultRun
  const program = d.paths.program
  const want = (app: AiApp) => !o.only || o.only.includes(app)
  const claude = want('claude') ? findProgram('claude', d) : null
  const codex = want('codex') ? findProgram('codex', d) : null
  const desktopThere = want('claude-desktop') && fs.existsSync(path.dirname(claudeDesktopConfig(d.home)))
  if (o.dryRun) {
    d.log(`Would put the program at ${program}`)
    for (const dir of nativeHostDirs(d.env)) d.log(`Would register the helper in ${dir}`)
    if (claude) d.log(`Would add "${CHROME_LOCAL_MCP_NAME}" to Claude Code (claude mcp add --scope user: ${shown(claudeCodeConfig(d), 'CLAUDE_CONFIG_DIR')})`)
    if (codex) d.log(`Would add "${CHROME_LOCAL_MCP_NAME}" to Codex (codex mcp add: ${shown(codexConfig(d), 'CODEX_HOME')})`)
    if (desktopThere) d.log(`Would add it to the Claude desktop app (${claudeDesktopConfig(d.home)}, a backup first)`)
    d.log('Would turn on every browser profile that has the extension')
    return true
  }
  privateDir(d.paths.base)
  privateDir(d.paths.bin)
  if (d.self && path.resolve(d.self) !== path.resolve(program)) {
    const tmp = `${program}.${process.pid}.tmp`
    fs.copyFileSync(d.self, tmp)
    fs.chmodSync(tmp, 0o755)
    fs.renameSync(tmp, program)
  }
  if (o.dev) fs.writeFileSync(d.paths.devFlag, 'the public development extension id is allowed\n', { mode: 0o600 })
  d.log(`✓ Program in ${program}`)
  const files = registerHost(d)
  if (files.length) d.log(`✓ Registered with your browsers:\n${files.map((f) => `  ${f}`).join('\n')}`)
  else d.log('! No Chrome, Edge or Brave was found.')
  if (claude) {
    run(claude, ['mcp', 'remove', '--scope', 'user', CHROME_LOCAL_MCP_NAME])
    d.log(run(claude, ['mcp', 'add', '--scope', 'user', CHROME_LOCAL_MCP_NAME, '--', program, 'mcp']) ? `✓ Added to Claude Code (${shown(claudeCodeConfig(d), 'CLAUDE_CONFIG_DIR')})` : '! Could not add it to Claude Code. Run: claude mcp add --scope user trina-chrome -- ' + program + ' mcp')
  }
  if (codex) {
    run(codex, ['mcp', 'remove', CHROME_LOCAL_MCP_NAME])
    d.log(run(codex, ['mcp', 'add', CHROME_LOCAL_MCP_NAME, '--', program, 'mcp']) ? `✓ Added to Codex (${shown(codexConfig(d), 'CODEX_HOME')})` : '! Could not add it to Codex. Run: codex mcp add trina-chrome -- ' + program + ' mcp')
  }
  const desktop = want('claude-desktop') ? addToClaudeDesktop(d.home, program) : 'absent'
  if (desktop === 'added') d.log(`✓ Added to the Claude desktop app (${claudeDesktopConfig(d.home)}; the settings before are in ${claudeDesktopConfig(d.home)}.bak)`)
  if (desktop === 'unreadable') d.log(`! The Claude desktop app's settings file (${claudeDesktopConfig(d.home)}) could not be read; it was left as it is.`)
  if (!claude && !codex && desktop === 'absent') {
    d.log(o.only ? `! ${o.only.map((a) => ({ claude: 'Claude Code', codex: 'Codex', 'claude-desktop': 'The Claude desktop app' })[a]).join(' or ')} was not found. Install ${o.only.length > 1 ? 'one' : 'it'}, then run this again.`
      : '! Claude Code, Codex or the Claude desktop app was not found. Install one, then run this again.')
  }
  let noExtension = false
  if (files.length && o.profiles !== 'none') {
    const job = new ConnectAll({ env: d.env, ids: d.ids, live: () => liveProfiles(d.paths.run) }, { stores: o.profiles === 'all' })
    const rows = await job.run(o.connectWaitMs ?? 40_000)
    if (rows.length) d.log(`Browser profiles:\n${checklistText(rows)}`)
    const missing = rows.filter((r) => r.state === 'install').length
    noExtension = missing === rows.length
    if (missing && !noExtension && o.profiles !== 'all') d.log(`${missing} profile(s) do not have the extension. To add it there too: ${program} connect --all`)
  }
  if (!files.length) {
    d.log('Not finished: install Chrome (or Edge or Brave) and the Trina AX extension in it, then run this same command again.')
    return false
  }
  if (noExtension) {
    d.log('Not finished: no browser profile has the Trina AX extension yet. Add the extension in Chrome, then run this same command again.')
    return false
  }
  d.log('Done. Quit your AI app completely (⌘Q) and open it again, then press "Done — check" in the extension.')
  return true
}

export function uninstall(d: InstallDeps): void {
  const run = d.run ?? defaultRun
  for (const dir of nativeHostDirs(d.env)) {
    const f = path.join(dir, `${CHROME_LOCAL_HOST}.json`)
    try { fs.unlinkSync(f); d.log(`✓ Removed ${f}`) } catch { /* not there */ }
  }
  const claude = findProgram('claude', d)
  if (claude && run(claude, ['mcp', 'remove', '--scope', 'user', CHROME_LOCAL_MCP_NAME])) d.log(`✓ Removed from Claude Code (${shown(claudeCodeConfig(d), 'CLAUDE_CONFIG_DIR')})`)
  const codex = findProgram('codex', d)
  if (codex && run(codex, ['mcp', 'remove', CHROME_LOCAL_MCP_NAME])) d.log(`✓ Removed from Codex (${shown(codexConfig(d), 'CODEX_HOME')})`)
  if (removeFromClaudeDesktop(d.home, d.paths.program)) d.log(`✓ Removed from the Claude desktop app (${claudeDesktopConfig(d.home)})`)
  // only our own folder, by its absolute path
  if (path.isAbsolute(d.paths.base) && path.basename(d.paths.base) === '.trina-chrome' && fs.existsSync(d.paths.base)) {
    fs.rmSync(d.paths.base, { recursive: true, force: true })
    d.log(`✓ Removed ${d.paths.base}`)
  }
  d.log('Done. You can remove the extension in chrome://extensions.')
}

export function status(d: InstallDeps): void {
  d.log(`Program: ${fs.existsSync(d.paths.program) ? d.paths.program : 'not installed'}`)
  for (const dir of nativeHostDirs(d.env)) d.log(`Helper in ${dir}: ${fs.existsSync(path.join(dir, `${CHROME_LOCAL_HOST}.json`)) ? 'registered' : 'not registered'}`)
  for (const p of listProfiles(d.env, d.ids)) d.log(`Profile ${p.name || p.email || p.dir} (${p.browser}): ${p.installed ? 'extension installed' : 'no extension'}`)
}
