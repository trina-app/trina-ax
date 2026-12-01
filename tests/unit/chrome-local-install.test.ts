// Setting up and removing standalone mode (chrome-extension/local/src/install.ts, build.ts; docs/decisions/
// 20261201-chrome-standalone-local-mcp.md) in a throwaway HOME: the helper's manifest with our ids only, the AI apps
// added through their own commands, the Claude desktop settings merged with a 0600 backup, a dry run that changes
// nothing, uninstall that removes only what it added; and the setup script's checks.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { addToClaudeDesktop, hostManifest, install, removeFromClaudeDesktop, uninstall } from '../../chrome-extension/local/src/install'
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
    expect(fs.statSync(path.join(desk, 'claude_desktop_config.json.bak')).mode & 0o777).toBe(0o600)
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
    expect(addToClaudeDesktop(home, '/p')).toBe('unreadable')
    expect(fs.readFileSync(path.join(desk, 'claude_desktop_config.json'), 'utf8')).toBe('{ not json')
    expect(addToClaudeDesktop(path.join(home, 'nobody'), '/p')).toBe('absent')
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
    expect(removeFromClaudeDesktop(home, '/some/other/program')).toBe(false)
    calls = []
    uninstall(d)
    expect(fs.existsSync(path.join(ud, 'NativeMessagingHosts', 'com.mycel.chrome_local.json'))).toBe(false)
    expect(fs.existsSync(d.paths.base)).toBe(false)
    expect(calls).toContainEqual(['claude', 'mcp', 'remove', '--scope', 'user', 'trina-chrome'])
    expect(calls).toContainEqual(['codex', 'mcp', 'remove', 'trina-chrome'])
    expect(JSON.parse(fs.readFileSync(path.join(desk, 'claude_desktop_config.json'), 'utf8'))).toEqual({ mcpServers: { other: { command: 'x' } } })
  })
})

describe('the setup script', () => {
  test('pinned version, both checksums, one function called on the last line, no sudo', () => {
    const s = installScript('0.10.0', { arm64: 'a'.repeat(64), x64: 'b'.repeat(64) })
    expect(s).toContain('base="https://trina.app/chrome/$version"')
    expect(s).toContain('version="0.10.0"')
    expect(s).toContain(`sum_arm64="${'a'.repeat(64)}"`)
    expect(s).toContain(`sum_x64="${'b'.repeat(64)}"`)
    expect(s.trim().split('\n').at(-1)).toBe('trina_chrome_setup "$@"')
    expect(s).toContain('[ "$got" != "$want" ]')
    expect(s).not.toContain('sudo ')
  })
  // the script itself stops on any system but macOS (it says so), so it runs only there
  test.skipIf(process.platform !== 'darwin')('a program that does not match its checksum is not installed', () => {
    const from = fs.mkdtempSync(path.join(os.tmpdir(), 'tci-from-'))
    for (const a of ['arm64', 'x64']) fs.writeFileSync(path.join(from, `trina-chrome-darwin-${a}`), '#!/bin/sh\necho ran > "$HOME/ran"\n', { mode: 0o755 })
    const script = path.join(from, 'install.sh')
    fs.writeFileSync(script, installScript('0.10.0', { arm64: '0'.repeat(64), x64: '0'.repeat(64) }))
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
