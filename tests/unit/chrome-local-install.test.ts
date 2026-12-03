// Setting up and removing standalone mode (chrome-extension/local/src/install.ts, build.ts; docs/decisions/
// 20261201-chrome-standalone-local-mcp.md) in a throwaway HOME: the helper's manifest with our ids only, the AI apps
// added through their own commands, the Claude desktop settings merged with a 0600 backup, a dry run that changes
// nothing, uninstall that removes only what it added; and the setup script's checks.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { addToClaudeDesktop, claudeCodeConfig, type InstallDeps, codexConfig, codexEntry, hostManifest, ourEntry, install, parseOnly, removeFromClaudeDesktop, setupApps, uninstall } from '../../chrome-extension/local/src/install'
import { fakeMcpApps } from '../lib/fake-mcp-apps'
import { pathsFor, pathsOfProgram } from '../../chrome-extension/local/src/paths'
import { installScript } from '../../chrome-extension/local/build'

const STORE = CHROME_EXTENSION_IDS.chromeStore
let home: string
let ud: string
let lines: string[]
let calls: string[][]
const deps = () => {
  const paths = pathsFor(home)
  fs.mkdirSync(path.join(home, 'bin'), { recursive: true })
  for (const n of ['claude', 'codex']) fs.writeFileSync(path.join(home, 'bin', n), '#!/bin/sh\n', { mode: 0o755 })
  fs.writeFileSync(path.join(home, 'self'), 'program bytes')
  const d: InstallDeps & { env: { env: Record<string, string> }; self: string } = {
    paths, home, ids: [STORE], log: (l: string) => lines.push(l),
    env: { platform: 'darwin' as const, home, env: { PATH: path.join(home, 'bin'), MYCEL_CHROME_DATA_DIRS: `chrome=${ud}` } as Record<string, string>, overrides: true },
    // the apps' own commands change their settings files, as the real ones do
    run: fakeMcpApps((): { claude: string; codex: string } => ({ claude: claudeCodeConfig(d).file, codex: codexConfig(d).file }), (c) => calls.push(c), (app, args) => failing?.(app, args) ?? false),
    self: path.join(home, 'self'),
  }
  return d
}
let failing: ((app: string, args: string[]) => boolean) | undefined

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tci-')))
  ud = fs.mkdtempSync(path.join(os.tmpdir(), 'tci-ud-'))
  lines = []
  calls = []
  failing = undefined
})
afterEach(() => { for (const d of [home, ud]) fs.rmSync(d, { recursive: true, force: true }) })

describe('install', () => {
  test('manifest, AI apps, Claude desktop merged; the program copied; idempotent', async () => {
    const desk = path.join(home, 'Library', 'Application Support', 'Claude')
    fs.mkdirSync(desk, { recursive: true })
    fs.writeFileSync(path.join(desk, 'claude_desktop_config.json'), JSON.stringify({ mcpServers: { other: { command: 'x', env: { API_KEY: 'k' } } }, theme: 'dark' }))
    const d = deps()
    await install(d, { profiles: 'none' })
    await install(d, { profiles: 'none' })
    const m = JSON.parse(fs.readFileSync(path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json'), 'utf8'))
    expect(m).toEqual(hostManifest(d.paths.program, [STORE]))
    expect(m.allowed_origins).toEqual([`chrome-extension://${STORE}/`])
    expect(fs.readFileSync(d.paths.program, 'utf8')).toBe('program bytes')
    expect(fs.statSync(d.paths.base).mode & 0o777).toBe(0o700)
    expect(calls).toContainEqual(['claude', 'mcp', 'add', '--scope', 'user', 'trina-chrome', '--', d.paths.program, 'mcp'])
    expect(calls).toContainEqual(['codex', 'mcp', 'add', 'trina-chrome', '--', d.paths.program, 'mcp'])
    const cfg = JSON.parse(fs.readFileSync(path.join(desk, 'claude_desktop_config.json'), 'utf8'))
    expect(cfg).toEqual({ mcpServers: { other: { command: 'x', env: { API_KEY: 'k' } }, 'trina-chrome': { command: d.paths.program, args: ['mcp'] } }, theme: 'dark' })
    // the backup was only kept until the change was written and read back
    expect(fs.existsSync(path.join(desk, 'claude_desktop_config.json.trina-chrome.bak'))).toBe(false)
    expect(lines.some((l) => l.startsWith('✓ Added to Claude Code'))).toBe(true)
    expect(fs.existsSync(d.paths.devFlag)).toBe(false)
  })
  test('a symlink in the manifest\'s place is replaced, never written through', async () => {
    const d = deps()
    const target = path.join(home, 'elsewhere.json')
    fs.writeFileSync(target, 'keep')
    fs.mkdirSync(path.join(ud, 'NativeMessagingHosts'), { recursive: true })
    fs.symlinkSync(target, path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json'))
    await install(d, { profiles: 'none' })
    expect(fs.readFileSync(target, 'utf8')).toBe('keep')
    expect(fs.lstatSync(path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json')).isSymbolicLink()).toBe(false)
  })
  test('an unreadable Claude desktop file is left alone', () => {
    const desk = path.join(home, 'Library', 'Application Support', 'Claude')
    fs.mkdirSync(desk, { recursive: true })
    fs.writeFileSync(path.join(desk, 'claude_desktop_config.json'), '{ not json')
    expect(addToClaudeDesktop(home, '/p', 'darwin')).toBe('unreadable')
    expect(fs.readFileSync(path.join(desk, 'claude_desktop_config.json'), 'utf8')).toBe('{ not json')
    expect(addToClaudeDesktop(path.join(home, 'nobody'), '/p', 'darwin')).toBe('absent')
  })
  test('each step names the file it changed; CODEX_HOME and CLAUDE_CONFIG_DIR are the files named', async () => {
    const desk = path.join(home, 'Library', 'Application Support', 'Claude')
    fs.mkdirSync(desk, { recursive: true })
    const d = deps()
    expect(await install(d, { profiles: 'none' })).toBe(true)
    expect(lines).toContain(`✓ Added to Codex (${path.join(home, '.codex', 'config.toml')})`)
    expect(lines).toContain(`✓ Added to Claude Code (${path.join(home, '.claude.json')})`)
    expect(lines.some((l) => l.startsWith('✓ Added to the Claude app (') && l.includes(path.join(desk, 'claude_desktop_config.json')))).toBe(true)
    expect(lines.some((l) => l.includes(path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json')))).toBe(true)
    lines = []
    const other = path.join(home, 'other-codex')
    const e = deps()
    e.env.env.CODEX_HOME = other
    e.env.env.CLAUDE_CONFIG_DIR = path.join(home, 'cc')
    await install(e, { profiles: 'none' })
    expect(lines).toContain(`✓ Added to Codex (${path.join(other, 'config.toml')}, from CODEX_HOME)`)
    expect(lines).toContain(`✓ Added to Claude Code (${path.join(home, 'cc', '.claude.json')}, from CLAUDE_CONFIG_DIR)`)
  })
  test('--only adds to the apps named and leaves the others as they are', async () => {
    const desk = path.join(home, 'Library', 'Application Support', 'Claude')
    fs.mkdirSync(desk, { recursive: true })
    const d = deps()
    await install(d, { profiles: 'none', only: ['claude'] })
    // nothing there under our name yet: only the add (no remove first)
    expect(calls.map((c) => c[0])).toEqual(['claude'])
    expect(fs.existsSync(path.join(desk, 'claude_desktop_config.json'))).toBe(false)
    expect(lines.some((l) => l.includes('Codex'))).toBe(false)
    expect(parseOnly('claude, codex')).toEqual(['claude', 'codex'])
    expect(parseOnly('claude-desktop')).toEqual(['claude-desktop'])
    expect(parseOnly(undefined)).toBeUndefined()
    expect(parseOnly('cursor')).toContain('--only takes claude, codex, claude-desktop')
    expect(parseOnly('')).toContain('--only takes')
  })
  test('no browser: says what to install and fails', async () => {
    const d = deps()
    const r = await install({ ...d, env: { ...d.env, env: { PATH: d.env.env.PATH, MYCEL_CHROME_DATA_DIRS: `chrome=${path.join(home, 'no-such-browser')}` } } }, { profiles: 'installed' })
    expect(r).toBe(false)
    expect(lines).toContain('! No Chrome, Edge or Brave was found.')
    expect(lines.at(-1)).toContain('Not finished: install Chrome')
    expect(lines.some((l) => l.startsWith('Done.'))).toBe(false)
  })
  test('--dry-run changes nothing', async () => {
    const d = deps()
    await install(d, { profiles: 'none', dryRun: true })
    expect(fs.existsSync(d.paths.base)).toBe(false)
    expect(fs.existsSync(path.join(ud, 'NativeMessagingHosts'))).toBe(false)
    expect(calls).toEqual([])
    expect(lines.some((l) => l.startsWith('Would'))).toBe(true)
  })
})

describe('uninstall', () => {
  test('removes the manifest, our app entries and our folder only', async () => {
    const desk = path.join(home, 'Library', 'Application Support', 'Claude')
    fs.mkdirSync(desk, { recursive: true })
    fs.writeFileSync(path.join(desk, 'claude_desktop_config.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }))
    const d = deps()
    await install(d, { profiles: 'none' })
    // someone else's trina-chrome entry is not ours to remove
    expect(removeFromClaudeDesktop(home, '/some/other/program', 'darwin')).toBe(false)
    calls = []
    uninstall(d)
    expect(fs.existsSync(path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json'))).toBe(false)
    expect(fs.existsSync(d.paths.base)).toBe(false)
    expect(calls).toContainEqual(['claude', 'mcp', 'remove', '--scope', 'user', 'trina-chrome'])
    expect(calls).toContainEqual(['codex', 'mcp', 'remove', 'trina-chrome'])
    expect(JSON.parse(fs.readFileSync(path.join(desk, 'claude_desktop_config.json'), 'utf8'))).toEqual({ mcpServers: { other: { command: 'x' } } })
  })
})

// Re-audit 2026-12-03 P3-2, P3-3
describe('re-audit 12-03: nothing of an earlier install stays behind', () => {
  test('the Claude app settings backup (which may hold other servers\' keys) goes after a good install and on uninstall', async () => {
    const desk = path.join(home, 'Library', 'Application Support', 'Claude')
    const bak = path.join(desk, 'claude_desktop_config.json.trina-chrome.bak')
    fs.mkdirSync(desk, { recursive: true })
    fs.writeFileSync(path.join(desk, 'claude_desktop_config.json'), JSON.stringify({ mcpServers: { other: { command: 'x', env: { API_KEY: 'new' } } } }))
    // an older version's backup, from before the key was rotated
    fs.writeFileSync(bak, JSON.stringify({ mcpServers: { other: { command: 'x', env: { API_KEY: 'old' } } } }), { mode: 0o600 })
    const d = deps()
    await install(d, { profiles: 'none' })
    expect(fs.existsSync(bak)).toBe(false)
    fs.writeFileSync(bak, 'left by an older version', { mode: 0o600 })
    uninstall(d)
    expect(fs.existsSync(bak)).toBe(false)
  })
  test('a normal install turns `install --dev` off again: the flag goes, the manifest has the store id only', async () => {
    const d = { ...deps(), ids: [STORE, CHROME_EXTENSION_IDS.dev] }
    fs.mkdirSync(d.paths.base, { recursive: true, mode: 0o700 })
    fs.writeFileSync(d.paths.devFlag, 'x')
    await install(d, { profiles: 'none' })
    expect(fs.existsSync(d.paths.devFlag)).toBe(false)
    const m = JSON.parse(fs.readFileSync(path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json'), 'utf8'))
    expect(m.allowed_origins).toEqual([`chrome-extension://${STORE}/`])
    // `install --dev` still sets it
    await install(d, { profiles: 'none', dev: true })
    expect(fs.existsSync(d.paths.devFlag)).toBe(true)
  })
})

describe('the setup script', () => {
  test('pinned version, both checksums, one function called on the last line, no sudo', () => {
    const s = installScript('0.10.0', { 'darwin-arm64': 'a'.repeat(64), 'darwin-x64': 'b'.repeat(64), 'linux-x64': 'c'.repeat(64), 'linux-arm64': 'd'.repeat(64) })
    expect(s).toContain('base="https://trina.app/chrome/$version"')
    expect(s).toContain('version="0.10.0"')
    expect(s).toContain(`sum_darwin_arm64="${'a'.repeat(64)}"`)
    expect(s).toContain(`sum_darwin_x64="${'b'.repeat(64)}"`)
    expect(s.trim().split('\n').at(-1)).toBe('trina_chrome_setup "$@"')
    expect(s).toContain('[ "$got" != "$want" ]')
    expect(s).not.toContain('sudo ')
  })
  // the script runs on a Mac and on Linux (it says so elsewhere)
  test.skipIf(process.platform === 'win32')('a program that does not match its checksum is not installed', () => {
    const from = fs.mkdtempSync(path.join(os.tmpdir(), 'tci-from-'))
    for (const a of ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']) fs.writeFileSync(path.join(from, `trina-chrome-${a}`), '#!/bin/sh\necho ran > "$HOME/ran"\n', { mode: 0o755 })
    const script = path.join(from, 'install.sh')
    fs.writeFileSync(script, installScript('0.10.0', { 'darwin-arm64': '0'.repeat(64), 'darwin-x64': '0'.repeat(64), 'linux-x64': '0'.repeat(64), 'linux-arm64': '0'.repeat(64) }))
    const r = Bun.spawnSync(['/bin/sh', script], { env: { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TRINA_CHROME_FROM: from } })
    expect(r.exitCode).toBe(1)
    expect(r.stdout.toString()).toContain('did not match its checksum')
    expect(fs.existsSync(path.join(home, 'ran'))).toBe(false)
    expect(fs.existsSync(path.join(home, '.trina-chrome', 'bin', 'trina-chrome'))).toBe(false)
    fs.rmSync(from, { recursive: true, force: true })
  })
})

describe('where the program keeps its files', () => {
  test('the helper and the MCP server use the folder they are installed in, whatever HOME started them', () => {
    expect(pathsOfProgram('/Users/kim/.trina-chrome/bin/trina-chrome')).toEqual(pathsFor('/Users/kim'))
    expect(pathsOfProgram('/tmp/x/trina-chrome-darwin-arm64')).toBeNull()
    expect(pathsOfProgram('/Users/kim/elsewhere/bin/trina-chrome')).toBeNull()
  })
})

// re-audit 12-04 C-P3-1: setup replaced, and uninstall removed, a server of the same name another tool added; a failed add
// left none. Only our own entry is replaced or removed, and ours comes back when the new add fails.
describe('re-audit 12-04: only our own "trina-chrome" entry in Claude Code and Codex', () => {
  test('another tool\'s server under our name: setup leaves it and says so; uninstall leaves it', async () => {
    const d = deps()
    const claudeFile = claudeCodeConfig(d).file
    fs.writeFileSync(claudeFile, JSON.stringify({ mcpServers: { 'trina-chrome': { type: 'stdio', command: '/opt/other-tool/bin/server', args: ['x'] } }, projects: {} }))
    const r = await setupApps(d, ['claude'])
    expect(r).toEqual([{ app: 'claude', state: 'failed', file: claudeFile }])
    expect(calls).toEqual([])
    expect(lines.some((l) => l.includes('already has another server named "trina-chrome" (/opt/other-tool/bin/server)'))).toBe(true)
    uninstall(d)
    expect(calls.filter((c) => c[1] === 'mcp')).toEqual([])
    expect(JSON.parse(fs.readFileSync(claudeFile, 'utf8')).mcpServers['trina-chrome'].command).toBe('/opt/other-tool/bin/server')
  })

  test('ours from an earlier setup is replaced; a failed add puts the earlier one back', async () => {
    const d = deps()
    const codexFile = codexConfig(d).file
    const older = path.join(d.paths.base, 'bin', 'trina-chrome-0.9')
    fs.mkdirSync(path.dirname(codexFile), { recursive: true })
    fs.writeFileSync(codexFile, `model = "o3"\n\n[mcp_servers.trina-chrome]\ncommand = ${JSON.stringify(older)}\nargs = ["mcp"]\n\n[mcp_servers.other]\ncommand = "x"\n`)
    failing = (app, args) => app === 'codex' && args[1] === 'add' && args.includes(d.paths.program)
    const r = await setupApps(d, ['codex'])
    expect(r).toEqual([{ app: 'codex', state: 'failed' }])
    expect(calls.map((c) => c.slice(0, 3).join(' '))).toEqual(['codex mcp remove', 'codex mcp add', 'codex mcp add'])
    expect(codexEntry(codexFile)).toEqual({ command: older, args: ['mcp'] })
    expect(lines.some((l) => l.includes('the earlier setup was put back'))).toBe(true)
    // the add works now: replaced with this program
    failing = undefined
    calls = []
    expect(await setupApps(d, ['codex'])).toEqual([{ app: 'codex', state: 'added', file: codexFile }])
    expect(codexEntry(codexFile)).toEqual({ command: d.paths.program, args: ['mcp'] })
    expect(fs.readFileSync(codexFile, 'utf8')).toContain('[mcp_servers.other]')
  })

  test('the TOML reader: quoted section names, literal strings, comments; an entry without a command is unknown', () => {
    const f = path.join(home, 'c.toml')
    fs.writeFileSync(f, `[mcp_servers."trina-chrome"] # ours\ncommand = 'C:\\Users\\a\\trina-chrome.exe'\nargs = ['mcp']\n`)
    expect(codexEntry(f)).toEqual({ command: 'C:\\Users\\a\\trina-chrome.exe', args: ['mcp'] })
    fs.writeFileSync(f, `[mcp_servers.trina-chrome]\nurl = "https://x"\n`)
    expect(codexEntry(f)).toBe('unknown')
    expect(codexEntry(path.join(home, 'none.toml'))).toBeNull()
    // a list over several lines: not read half
    fs.writeFileSync(f, `[mcp_servers.trina-chrome]\ncommand = "/x/trina-chrome"\nargs = [\n  "mcp",\n]\n`)
    expect(codexEntry(f)).toBe('unknown')
    // the name in other TOML forms: there, not read (codex mcp add would overwrite it)
    for (const t of ['[mcp_servers]\ntrina-chrome = { command = "x" }\n', 'mcp_servers.trina-chrome.command = "x"\n', '[ mcp_servers.trina-chrome ]\ncommand = "x"\n', '[mcp_servers]\n"trina-chrome" = { command = "x" }\n']) {
      fs.writeFileSync(f, t)
      expect(codexEntry(f)).toBe('unknown')
    }
    fs.writeFileSync(f, `[mcp_servers.other]\ncommand = "/a/trina-chrome"\nargs = ["--trina-chrome-x"]\n`)
    expect(codexEntry(f)).toBeNull()
  })

  test('Codex: an entry under our name it could not read is never overwritten (codex mcp add replaces one)', async () => {
    const d = deps()
    const codexFile = codexConfig(d).file
    fs.mkdirSync(path.dirname(codexFile), { recursive: true })
    const other = `[mcp_servers]\ntrina-chrome = { command = "/other/tool", args = ["serve"] }\n`
    fs.writeFileSync(codexFile, other)
    calls = []
    expect(await setupApps(d, ['codex'])).toEqual([{ app: 'codex', state: 'failed', file: codexFile }])
    expect(calls.filter((c) => c[0] === 'codex')).toEqual([])
    expect(fs.readFileSync(codexFile, 'utf8')).toBe(other)
  })

  test('our program from an earlier install elsewhere (a package folder) is still ours', () => {
    const paths = { program: '/home/a/.trina-chrome/bin/trina-chrome', base: '/home/a/.trina-chrome' }
    expect(ourEntry({ command: '/usr/lib/trina-chrome/trina-chrome', args: ['mcp'] }, paths, 'linux')).toBe(true)
    expect(ourEntry({ command: '/usr/lib/trina-chrome/trina-chrome', args: ['serve'] }, paths, 'linux')).toBe(false)
    expect(ourEntry({ command: '/opt/other/server', args: ['mcp'] }, paths, 'linux')).toBe(false)
    expect(ourEntry('unknown', paths, 'linux')).toBe(false)
  })
})
