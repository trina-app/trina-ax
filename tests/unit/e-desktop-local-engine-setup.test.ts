// The side panel's Set up for the local engines (docs/decisions/20261129-chrome-local-engines.md): the request's strict
// schema, the fixed argument lists, Codex's config.toml edit (one line, once, nothing else touched) and the runner's
// setup with a stand-in for spawn (the found program only, no shell) behind fake `claude` / `codex` status scripts.
import { afterEach, describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { LocalEngineRequest, LocalSetupResult } from '@mycel/shared/local-engine'
import { codexApproveConfig, CONNECTOR_NAME, mcpNamesFrom, setupArgs, setupNameOk, setupServerName } from '../../desktop/src/common/local-engine'
import { LocalEngines } from '../../desktop/src/main/local-engines'

const TEAM = 'https://acme.trina.test'
const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'les-'))
  cleanup.push(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}

describe('the request', () => {
  test('engine.setup: an engine and the team address, nothing else', () => {
    expect(LocalEngineRequest.safeParse({ type: 'engine.setup', engine: 'codex', origin: TEAM }).success).toBe(true)
    expect(LocalEngineRequest.safeParse({ type: 'engine.setup', engine: 'claude-code', origin: 'http://localhost:3000' }).success).toBe(true)
    for (const bad of [
      { type: 'engine.setup', engine: 'codex', origin: TEAM, name: 'x' },
      { type: 'engine.setup', engine: 'codex', origin: `${TEAM}/mcp` },
      { type: 'engine.setup', engine: 'codex', origin: 'http://acme.trina.test' },
      { type: 'engine.setup', engine: 'sh', origin: TEAM },
      { type: 'engine.setup', engine: 'codex' },
    ]) expect(LocalEngineRequest.safeParse(bad).success).toBe(false)
    expect(LocalSetupResult.safeParse({ type: 'engine.setup.done', engine: 'codex', ok: false, error: 'timeout' }).success).toBe(true)
  })
  test('fixed arguments; a name is never an option', () => {
    expect(CONNECTOR_NAME).toBe('trina-ax')
    expect(setupArgs('claude-code', 'trina-ax', TEAM)).toEqual({ add: ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'trina-ax', `${TEAM}/mcp`], login: ['mcp', 'login', 'trina-ax'] })
    expect(setupArgs('codex', 'trina-ax', TEAM)).toEqual({ add: ['mcp', 'add', 'trina-ax', '--url', `${TEAM}/mcp`], login: ['mcp', 'login', 'trina-ax'] })
    expect(setupNameOk('claude-code', 'claude.ai Trina AX')).toBe(true)
    expect(setupNameOk('claude-code', '--help')).toBe(false)
    expect(setupNameOk('claude-code', 'a\nb')).toBe(false)
    expect(setupNameOk('codex', 'trina ax')).toBe(false)
  })
})

describe("Codex's config.toml", () => {
  const URL_ = `${TEAM}/mcp`
  const file = [
    'model = "gpt-5"  # mine',
    '',
    '[mcp_servers.other]',
    'url = "https://other.test/mcp"',
    '',
    '[mcp_servers.trina-ax]',
    `url = "${URL_}"`,
    '',
    '[mcp_servers.trina-ax.tools.navigate]',
    'approval_mode = "prompt"',
    '',
  ].join('\n')
  test('the key added once under the exact table; every other byte kept; a second time: no change', () => {
    const out = codexApproveConfig(file, 'trina-ax', URL_)!
    expect(out).toBe(file.replace('[mcp_servers.trina-ax]\n', '[mcp_servers.trina-ax]\ndefault_tools_approval_mode = "approve"\n'))
    expect(codexApproveConfig(out, 'trina-ax', URL_)).toBeNull()
    // the other table and the sub-table are untouched
    expect(out.split('[mcp_servers.trina-ax]')[0]).toBe(file.split('[mcp_servers.trina-ax]')[0])
    // a quoted header, CRLF, a header at the end with no newline
    expect(codexApproveConfig('[mcp_servers."trina-ax"]\r\nurl = "x"\r\n', 'trina-ax', URL_)).toBe('[mcp_servers."trina-ax"]\r\ndefault_tools_approval_mode = "approve"\r\nurl = "x"\r\n')
    expect(codexApproveConfig('a = 1\n[mcp_servers.trina-ax]', 'trina-ax', URL_)).toBe('a = 1\n[mcp_servers.trina-ax]\ndefault_tools_approval_mode = "approve"\n')
    // the key already there (any value): left as the person set it
    expect(codexApproveConfig('[mcp_servers.trina-ax]\ndefault_tools_approval_mode = "prompt"\n', 'trina-ax', URL_)).toBeNull()
    // a similar name is another table
    expect(codexApproveConfig('[mcp_servers.trina-ax-2]\nurl = "y"\n', 'trina-ax', URL_)).toBe(`[mcp_servers.trina-ax-2]\nurl = "y"\n\n[mcp_servers.trina-ax]\nurl = "${URL_}"\ndefault_tools_approval_mode = "approve"\n`)
  })
  test('no file: the table as codex writes it; another form of the server: left alone; a bad name: nothing', () => {
    expect(codexApproveConfig(null, 'trina-ax', URL_)).toBe(`[mcp_servers.trina-ax]\nurl = "${URL_}"\ndefault_tools_approval_mode = "approve"\n`)
    expect(codexApproveConfig(`mcp_servers.trina-ax.url = "${URL_}"\n`, 'trina-ax', URL_)).toBeNull()
    expect(codexApproveConfig(`mcp_servers = { trina-ax = { url = "${URL_}" } }\n`, 'trina-ax', URL_)).toBeNull()
    expect(codexApproveConfig(file, 'x"]\n[evil', URL_)).toBeNull()
  })

  test('a multi-line array line that starts with "[" does not end the table (no second key: Codex would not start)', () => {
    const t = '[mcp_servers.trina-ax]\nurl = "x"\nscopes = [\n  ["a"],\n]\ndefault_tools_approval_mode = "approve"\n'
    expect(codexApproveConfig(t, 'trina-ax', URL_)).toBeNull()
  })
})

describe('the server name (review: never another server\'s)', () => {
  test('ours, else with the team\'s host label, else none', () => {
    expect(setupServerName('https://acme.trina.app', [])).toBe(CONNECTOR_NAME)
    expect(setupServerName('https://acme.trina.app', [CONNECTOR_NAME, 'github'])).toBe(`${CONNECTOR_NAME}-acme`)
    expect(setupServerName('https://acme.trina.app', [CONNECTOR_NAME, `${CONNECTOR_NAME}-acme`])).toBeNull()
  })
  test('every name the CLIs list', () => {
    expect(mcpNamesFrom('codex', JSON.stringify([{ name: 'trina-ax' }, { name: 'gh' }]))).toEqual(['trina-ax', 'gh'])
    expect(mcpNamesFrom('codex', 'not json')).toEqual([])
    expect(mcpNamesFrom('claude-code', 'Checking MCP server health...\n\ntrina-ax: https://other.example/mcp (HTTP) - ✓ Connected\ngh: npx gh-mcp - ✗ Failed\n')).toEqual(['trina-ax', 'gh'])
  })
})

// ---------------------------------------------------------------- the runner
/** status scripts: `mcp list` prints the file `list` (empty: no server); the setup's own steps go to the stand-in */
function clis(dir: string) {
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  const list = path.join(dir, 'list')
  fs.writeFileSync(list, '')
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\ncase "$1" in\n  --version) echo "9.9.9 (Claude Code)" ;;\n  auth) echo '{"loggedIn": true}' ;;\n  mcp) cat "${list}" ;;\nesac\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'codex'), `#!/bin/sh\ncase "$1" in\n  --version) echo "codex-cli 9.9.9" ;;\n  login) echo "Logged in" ;;\n  mcp) if [ -s "${list}" ]; then cat "${list}"; else echo '[]'; fi ;;\nesac\n`, { mode: 0o755 })
  return { bin, list }
}

type Call = { bin: string; args: string[]; opts: Record<string, unknown> }
/** spawn's stand-in: records the call, then exits with what `step` says (and may change the list first) */
function fakeSpawn(step: (c: Call) => { code: number; err?: string; hang?: true }) {
  const calls: Call[] = []
  const killed: string[] = []
  const spawn = ((bin: string, args: string[], opts: Record<string, unknown>) => {
    const c = { bin, args: [...args], opts }
    calls.push(c)
    const child = Object.assign(new EventEmitter(), { pid: undefined, stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: (s: string) => { killed.push(s); setTimeout(() => child.emit('close', null), 1); return true } })
    const r = step(c)
    if (!r.hang) setTimeout(() => { if (r.err) child.stderr.write(r.err); child.emit('close', r.code) }, 5)
    return child
  }) as unknown as typeof import('node:child_process').spawn
  return { spawn, calls, killed }
}

describe('setup', () => {
  test('Claude Code, missing: add with the fixed argv (user scope, our name), then its sign-in; the fresh status comes back', async () => {
    const dir = tmp()
    const { bin, list } = clis(dir)
    const f = fakeSpawn((c) => {
      if (c.args[1] === 'add') fs.writeFileSync(list, `trina-ax: ${TEAM}/mcp (HTTP) - ! Needs authentication\n`)
      if (c.args[1] === 'login') fs.writeFileSync(list, `trina-ax: ${TEAM}/mcp (HTTP) - ✔ Connected\n`)
      return { code: 0 }
    })
    const e = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), searchPath: () => [bin], spawn: f.spawn })
    // the status before: cached as missing
    expect((await e.status('claude-code', TEAM)).status.mcp).toEqual({ state: 'missing' })
    const r = await e.setup('claude-code', TEAM)
    expect(r).toMatchObject({ type: 'engine.setup.done', engine: 'claude-code', ok: true, status: { ready: true, mcp: { state: 'ready', name: 'trina-ax' } } })
    expect(f.calls.map((c) => [c.bin, c.args])).toEqual([
      [path.join(bin, 'claude'), ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'trina-ax', `${TEAM}/mcp`]],
      [path.join(bin, 'claude'), ['mcp', 'login', 'trina-ax']],
    ])
    for (const c of f.calls) expect(c.opts.shell).toBe(false)
    // the app's cache has the fresh status (the panel's next status check sees it)
    expect((await e.status('claude-code', TEAM)).status.mcp).toEqual({ state: 'ready', name: 'trina-ax' })
  })
  test('Claude Code, already listed under another name: only its sign-in, under that name', async () => {
    const dir = tmp()
    const { bin, list } = clis(dir)
    fs.writeFileSync(list, `claude.ai Trina AX: ${TEAM}/mcp - ! Needs authentication\n`)
    const f = fakeSpawn(() => { fs.writeFileSync(list, `claude.ai Trina AX: ${TEAM}/mcp - ✔ Connected\n`); return { code: 0 } })
    const e = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), searchPath: () => [bin], spawn: f.spawn })
    expect((await e.setup('claude-code', TEAM)).ok).toBe(true)
    expect(f.calls.map((c) => c.args)).toEqual([['mcp', 'login', 'claude.ai Trina AX']])
  })
  test('Codex, missing: add, the approval key in config.toml (mode kept, other tables untouched), then its sign-in', async () => {
    const dir = tmp()
    const { bin, list } = clis(dir)
    const codexHome = path.join(dir, 'codex')
    fs.mkdirSync(codexHome)
    const cfg = path.join(codexHome, 'config.toml')
    fs.writeFileSync(cfg, 'model = "x"\n\n[mcp_servers.other]\nurl = "https://other.test/mcp"\n', { mode: 0o640 })
    const server = (auth: string) => JSON.stringify([{ name: 'trina-ax', enabled: true, transport: { type: 'streamable_http', url: `${TEAM}/mcp` }, auth_status: auth }])
    const f = fakeSpawn((c) => {
      if (c.args[1] === 'add') { fs.appendFileSync(cfg, `\n[mcp_servers.trina-ax]\nurl = "${TEAM}/mcp"\n`); fs.writeFileSync(list, server('not_logged_in')) }
      if (c.args[1] === 'login') fs.writeFileSync(list, server('o_auth'))
      return { code: 0 }
    })
    const e = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), codexHome, searchPath: () => [bin], spawn: f.spawn })
    const r = await e.setup('codex', TEAM)
    expect(r).toMatchObject({ ok: true, status: { mcp: { state: 'ready', name: 'trina-ax' } } })
    expect(f.calls.map((c) => c.args)).toEqual([['mcp', 'add', 'trina-ax', '--url', `${TEAM}/mcp`], ['mcp', 'login', 'trina-ax']])
    expect(fs.readFileSync(cfg, 'utf8')).toBe(`model = "x"\n\n[mcp_servers.other]\nurl = "https://other.test/mcp"\n\n[mcp_servers.trina-ax]\ndefault_tools_approval_mode = "approve"\nurl = "${TEAM}/mcp"\n`)
    expect(fs.statSync(cfg).mode & 0o777).toBe(0o640)
    expect(fs.readdirSync(codexHome)).toEqual(['config.toml'])
    // again (signed out of the server since): only the sign-in, the file unchanged
    fs.writeFileSync(list, server('not_logged_in'))
    const before = fs.readFileSync(cfg)
    const f2 = fakeSpawn(() => { fs.writeFileSync(list, server('o_auth')); return { code: 0 } })
    const e2 = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), codexHome, searchPath: () => [bin], spawn: f2.spawn })
    expect((await e2.setup('codex', TEAM)).ok).toBe(true)
    expect(f2.calls.map((c) => c.args)).toEqual([['mcp', 'login', 'trina-ax']])
    expect(fs.readFileSync(cfg).equals(before)).toBe(true)
  })
  test('Codex with no config.toml after the add: the file is made with the table', async () => {
    const dir = tmp()
    const { bin, list } = clis(dir)
    const codexHome = path.join(dir, 'codex')
    const f = fakeSpawn((c) => {
      fs.writeFileSync(list, JSON.stringify([{ name: 'trina-ax', enabled: true, transport: { url: `${TEAM}/mcp` }, auth_status: c.args[1] === 'login' ? 'o_auth' : 'not_logged_in' }]))
      return { code: 0 }
    })
    const e = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), codexHome, searchPath: () => [bin], spawn: f.spawn })
    expect((await e.setup('codex', TEAM)).ok).toBe(true)
    expect(fs.readFileSync(path.join(codexHome, 'config.toml'), 'utf8')).toBe(`[mcp_servers.trina-ax]\nurl = "${TEAM}/mcp"\ndefault_tools_approval_mode = "approve"\n`)
  })
  test('one at a time per engine; a sign-in not finished in time is ended; failures say which', async () => {
    const dir = tmp()
    const { bin, list } = clis(dir)
    fs.writeFileSync(list, `trina-ax: ${TEAM}/mcp (HTTP) - ! Needs authentication\n`)
    const f = fakeSpawn(() => ({ code: 0, hang: true }))
    const e = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), searchPath: () => [bin], spawn: f.spawn, signinMs: 200 })
    const a = e.setup('claude-code', TEAM)
    const b = e.setup('claude-code', TEAM)
    expect(b).toBe(a)
    expect(await a).toMatchObject({ ok: false, error: 'timeout' })
    expect(f.calls).toHaveLength(1)
    expect(f.killed.length).toBeGreaterThan(0)
    // the add fails: add_failed with the CLI's last words; the sign-in fails: signin_failed
    fs.writeFileSync(list, '')
    const g = fakeSpawn(() => ({ code: 1, err: 'MCP server trina-ax already exists in user config\n' }))
    const e2 = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), searchPath: () => [bin], spawn: g.spawn })
    expect(await e2.setup('claude-code', TEAM)).toEqual({ type: 'engine.setup.done', engine: 'claude-code', ok: false, error: 'add_failed', detail: 'MCP server trina-ax already exists in user config' })
    expect(g.calls).toHaveLength(1)
    fs.writeFileSync(list, `trina-ax: ${TEAM}/mcp (HTTP) - ! Needs authentication\n`)
    const h = fakeSpawn(() => ({ code: 1 }))
    const e3 = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), searchPath: () => [bin], spawn: h.spawn })
    expect(await e3.setup('claude-code', TEAM)).toMatchObject({ ok: false, error: 'signin_failed' })
    // no program: nothing started
    const none = new LocalEngines({ userData: path.join(dir, 'ud'), home: path.join(dir, 'home'), searchPath: () => [tmp()], spawn: h.spawn })
    expect(await none.setup('claude-code', TEAM)).toEqual({ type: 'engine.setup.done', engine: 'claude-code', ok: false, error: 'not_installed' })
    expect(h.calls).toHaveLength(1)
  })
})
