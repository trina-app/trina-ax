// Setting up and removing standalone mode (chrome-extension/local/src/install.ts, build.ts; docs/decisions/
// 20261201-chrome-standalone-local-mcp.md) in a throwaway HOME: the helper's manifest with our ids only, the AI apps
// added through their own commands, the Claude desktop settings merged with a 0600 backup, a dry run that changes
// nothing, uninstall that removes only what it added; and the setup script's checks.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { addToClaudeDesktop, hostManifest, install, parseOnly, removeFromClaudeDesktop, uninstall } from '../../chrome-extension/local/src/install'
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
  return {
    paths, home, ids: [STORE], log: (l: string) => lines.push(l),
    env: { platform: 'darwin' as const, home, env: { PATH: path.join(home, 'bin'), MYCEL_CHROME_DATA_DIRS: `chrome=${ud}` }, overrides: true },
    run: (file: string, args: string[]) => { calls.push([path.basename(file), ...args]); return true },
    self: path.join(home, 'self'),
  }
}

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tci-')))
  ud = fs.mkdtempSync(path.join(os.tmpdir(), 'tci-ud-'))
  lines = []
  calls = []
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
    await install({ ...e, env: { ...e.env, env: { ...e.env.env, CODEX_HOME: other, CLAUDE_CONFIG_DIR: path.join(home, 'cc') } } }, { profiles: 'none' })
    expect(lines).toContain(`✓ Added to Codex (${path.join(other, 'config.toml')}, from CODEX_HOME)`)
    expect(lines).toContain(`✓ Added to Claude Code (${path.join(home, 'cc', '.claude.json')}, from CLAUDE_CONFIG_DIR)`)
  })
  test('--only adds to the apps named and leaves the others as they are', async () => {
    const desk = path.join(home, 'Library', 'Application Support', 'Claude')
    fs.mkdirSync(desk, { recursive: true })
    const d = deps()
    await install(d, { profiles: 'none', only: ['claude'] })
    expect(calls.map((c) => c[0])).toEqual(['claude', 'claude'])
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
