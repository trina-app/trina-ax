// Local Claude Code, the desktop app's side (docs/decisions/20261208-dev-mode-local-claude.md; desktop/src/main/dev-agent.ts
// and common/dev-agent.ts): the CLI's arguments per mode, its environment, the loopback forwarder's paths, the permission
// prompt tool's MCP answers, the version check and the event batches; then the runner with a FAKE `claude` (a bun
// script that records its folder, argv and environment, calls the forwarder and the approve tool, and prints
// stream-json) against a fake team server: never the real Anthropic API.
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEV_AGENT_MIN_CLI, DEV_PROXY_PATH, DEV_TOKEN_HEADER, type DevAgentEvents } from '@mycel/shared/api/dev-agent'
import { approvalText, cliVersionOf, DEV_APPROVE_TOOL, devAgentArgs, devAgentEnv, devMcpConfig, devProxyTarget, editInFolder, EventPipe, forwarderRoute, forwardHeaders, hasAppendFileFlag, hasEffortFlag, mcpStep, teamMcpHeaders, sessionIdOf, stdinMessage, turnPathOk, versionAtLeast, type DevAgentHttp } from '../../desktop/src/common/dev-agent'
import { DevAgent } from '../../desktop/src/main/dev-agent'
import { LocalEngines } from '../../desktop/src/main/local-engines'

setDefaultTimeout(30_000)
const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
const tmp = () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devagent-')))
  cleanup.push(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('the CLI\'s arguments', () => {
  const base = { model: null, effort: null, resume: null, mcpConfig: '/data/dev-agent/mcp-1.json', effortFlag: true }
  test('each mode: stream-json in and out, the approve tool, the CLI\'s own permission mode', () => {
    const fixed = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--mcp-config', '/data/dev-agent/mcp-1.json', '--permission-prompt-tool', DEV_APPROVE_TOOL, '--permission-mode']
    expect(devAgentArgs({ ...base, mode: 'ask' })).toEqual([...fixed, 'default'])
    expect(devAgentArgs({ ...base, mode: 'auto-edit' })).toEqual([...fixed, 'acceptEdits'])
    expect(devAgentArgs({ ...base, mode: 'full' })).toEqual([...fixed, 'bypassPermissions'])
    expect(DEV_APPROVE_TOOL).toBe('mcp__mycel_dev__approve')
  })
  test('model, effort (only when the CLI has --effort) and resume; never a value that reads as a flag; no settings switched off', () => {
    const SID = '2bad7934-7027-4bb2-8b15-cc4cd9c06614'
    const a = devAgentArgs({ ...base, mode: 'ask', model: 'claude-sonnet-4-5', effort: 'high', resume: SID })
    expect(a.slice(-6)).toEqual(['--model', 'claude-sonnet-4-5', '--effort', 'high', '--resume', SID])
    expect(devAgentArgs({ ...base, mode: 'ask', effort: 'low', effortFlag: false })).not.toContain('--effort')
    const bad = devAgentArgs({ ...base, mode: 'ask', model: '--dangerously-skip-permissions', resume: '-x' })
    expect(bad).not.toContain('--model')
    expect(bad).not.toContain('--resume')
    expect(bad.join(' ')).not.toContain('--setting-sources')
    expect(bad.join(' ')).not.toContain('--bare')
    // --mcp-config takes several values: a flag always follows it
    expect(bad[bad.indexOf('--mcp-config') + 2]!.startsWith('--')).toBe(true)
    expect(hasEffortFlag('  --effort <level>   Effort level')).toBe(true)
    expect(hasEffortFlag('  --model <model>')).toBe(false)
  })
  test('the message goes on stdin as one stream-json user line', () => {
    expect(JSON.parse(stdinMessage('fix the build --dangerously'))).toEqual({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'fix the build --dangerously' }] } })
  })
  test('environment: the forwarder and a dummy key; no other sign-in, provider or app value', () => {
    const env = devAgentEnv({ PATH: '/usr/bin', HOME: '/h', ANTHROPIC_AUTH_TOKEN: 'a', anthropic_api_key: 'b', CLAUDE_CODE_OAUTH_TOKEN: 'c', CLAUDE_CODE_USE_BEDROCK: '1', MYCEL_TOKEN: 'd', CLAUDECODE: '1', ANTHROPIC_BASE_URL: 'https://elsewhere' }, 'http://127.0.0.1:5/s')
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/h', ANTHROPIC_BASE_URL: 'http://127.0.0.1:5/s', ANTHROPIC_API_KEY: 'dummy-local' })
  })
  test('versions', () => {
    expect(cliVersionOf('2.1.339 (Claude Code)\n')).toBe('2.1.339')
    expect(cliVersionOf('nope')).toBeNull()
    expect(versionAtLeast('2.1.339', DEV_AGENT_MIN_CLI)).toBe(true)
    expect(versionAtLeast('2.1.0', '2.1.0')).toBe(true)
    expect(versionAtLeast('2.0.99', '2.1.0')).toBe(false)
    expect(versionAtLeast('10.0.0', '9.9.9')).toBe(true)
    expect(versionAtLeast('1.9.0', '1.10.0')).toBe(false)
  })
})

describe('the loopback forwarder', () => {
  const S = 'sEcReT_abc-123'
  test('only POST, the run\'s secret, the CLI\'s model paths and the MCP path', () => {
    expect(forwarderRoute('POST', `/${S}/v1/messages`, S)).toEqual({ route: 'messages', search: '' })
    expect(forwarderRoute('POST', `/${S}/v1/messages?beta=true`, S)).toEqual({ route: 'messages', search: '?beta=true' })
    expect(forwarderRoute('POST', `/${S}/v1/messages/count_tokens?beta=true`, S)).toEqual({ route: 'count_tokens', search: '?beta=true' })
    expect(forwarderRoute('POST', `/${S}/mcp`, S)).toEqual({ route: 'mcp', search: '' })
    for (const [m, u] of [['GET', `/${S}/v1/messages`], ['POST', '/wrong/v1/messages'], ['POST', `/${S}x/v1/messages`], ['POST', `/${S}/v1/models`], ['POST', `/${S}/api/hello`], ['POST', `/${S}`], ['POST', '/v1/messages'], ['POST', `/${S}/v1/messages/../count_tokens`], ['POST', `/${S}/v1/messages?x=<script>`], ['POST', `/${S}/mcp?x=1`]] as const) {
      expect(forwarderRoute(m, u, S)).toBeNull()
    }
    expect(forwarderRoute('POST', `/${S}/v1/messages`, '')).toBeNull()
  })
  test('count_tokens goes to the contract\'s count-tokens path', () => {
    expect(devProxyTarget(DEV_PROXY_PATH, 'messages', '?beta=true')).toBe('/api/dev-proxy/v1/messages?beta=true')
    expect(devProxyTarget(DEV_PROXY_PATH, 'count_tokens', '')).toBe('/api/dev-proxy/v1/messages/count-tokens')
  })
  test('headers: never the CLI\'s key or authorization; the dev token added', () => {
    const h = forwardHeaders({ 'x-api-key': 'dummy-local', authorization: 'Bearer x', cookie: 'a=b', 'anthropic-version': '2023-06-01', 'anthropic-beta': 'a-2025-01-01', 'content-type': 'application/json', host: '127.0.0.1', 'x-bad': 'a\r\nb' }, 'mdv_token_1234567890123')
    expect(h).toEqual({ 'anthropic-version': '2023-06-01', 'anthropic-beta': 'a-2025-01-01', 'content-type': 'application/json', [DEV_TOKEN_HEADER]: 'mdv_token_1234567890123' })
  })
  test('the MCP config names the app\'s server at the secret path', () => {
    expect(JSON.parse(devMcpConfig(4567, S))).toEqual({ mcpServers: { mycel_dev: { type: 'http', url: `http://127.0.0.1:4567/${S}/mcp` } } })
    expect(JSON.parse(devMcpConfig(4567, S, true)).mcpServers.mycel_team).toEqual({ type: 'http', url: `http://127.0.0.1:4567/${S}/team-mcp` })
    expect(forwarderRoute('POST', `/${S}/team-mcp`, S)).toEqual({ route: 'team-mcp', search: '' })
    expect(forwarderRoute('POST', `/${S}/team-mcp?x=1`, S)).toBeNull()
    expect(teamMcpHeaders({ 'content-type': 'application/json', cookie: 'a', authorization: 'Bearer x', 'x-api-key': 'k' }, 'mdv_token_1234567890123')).toEqual({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', [DEV_TOKEN_HEADER]: 'mdv_token_1234567890123' })
    expect(hasAppendFileFlag('  --append-system-prompt-file <file>')).toBe(true)
    expect(hasAppendFileFlag('  --append-system-prompt[-file], --add-dir')).toBe(true)
    expect(hasAppendFileFlag('  --append-system-prompt <prompt>')).toBe(false)
    const a = devAgentArgs({ mode: 'ask', model: null, effort: null, resume: null, mcpConfig: '/m.json', effortFlag: false, teamTools: true, contextFile: '/c.md' })
    expect(a.slice(-4)).toEqual(['--allowedTools', 'mcp__mycel_team', '--append-system-prompt-file', '/c.md'])
  })
})

describe('the permission prompt tool', () => {
  test('MCP: initialize, tools/list, notifications, tools/call', () => {
    expect(mcpStep({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ kind: 'accepted' })
    const init = mcpStep({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25' } })
    expect(init.kind === 'reply' && (init.json as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-11-25')
    const list = mcpStep({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(list.kind === 'reply' && (list.json as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name)).toEqual(['approve'])
    expect(mcpStep({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_1' } } })).toEqual({ kind: 'call', id: 2, args: { tool: 'Bash', input: { command: 'ls' }, toolUseId: 'toolu_1' } })
    expect(mcpStep({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'Bash', input: 'ls' } } })).toEqual({ kind: 'call', id: 3, args: null })
    const other = mcpStep({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'other' } })
    expect(other.kind === 'reply' && (other.json as { error?: unknown }).error).toBeTruthy()
    const unknown = mcpStep({ jsonrpc: '2.0', id: 5, method: 'server/discover' })
    expect(unknown.kind === 'reply' && (unknown.json as { error: { code: number } }).error.code).toBe(-32601)
  })
  test('the result JSON as Claude Code reads it', () => {
    expect(JSON.parse(approvalText({ behavior: 'allow' }, { command: 'ls' }))).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } })
    expect(JSON.parse(approvalText({ behavior: 'deny', message: 'The user said no.' }, { command: 'ls' }))).toEqual({ behavior: 'deny', message: 'The user said no.' })
    expect(JSON.parse(approvalText({ behavior: 'pending' }, {})).behavior).toBe('deny')
    expect(JSON.parse(approvalText(null, {})).behavior).toBe('deny')
  })
  test('paths: only the turn\'s own', () => {
    const T = '01900000-0000-7000-8000-000000000001'
    expect(turnPathOk(`/api/dev-agent/turns/${T}/events`, T, 'events')).toBe(true)
    expect(turnPathOk(`/api/dev-agent/turns/${T}/ask`, T, 'events')).toBe(false)
    expect(turnPathOk(`/api/dev-agent/turns/other/events`, T, 'events')).toBe(false)
    expect(sessionIdOf('{"type":"system","subtype":"init","session_id":"abc-1"}')).toBe('abc-1')
    expect(sessionIdOf('{"type":"assistant","session_id":"abc-1"}')).toBeNull()
    expect(sessionIdOf('{"type":"result","session_id":"--x"}')).toBeNull()
  })
})

describe('Auto-edit: an edit inside the chat\'s folder runs without a card (decided in the app)', () => {
  test.skipIf(process.platform === 'win32')('inside by its real path only; never .git or .claude, a symlink out, `..`, a relative path or another tool', () => {
    const root = tmp()
    const folder = path.join(root, 'shop')
    fs.mkdirSync(path.join(folder, 'src'), { recursive: true })
    fs.mkdirSync(path.join(root, 'outside'))
    fs.symlinkSync(path.join(root, 'outside'), path.join(folder, 'link'))
    fs.symlinkSync('/etc/hosts', path.join(folder, 'hosts'))
    expect(editInFolder('Edit', { file_path: path.join(folder, 'src/a.ts') }, folder)).toBe(true)
    expect(editInFolder('Write', { file_path: path.join(folder, 'new/b.ts') }, folder)).toBe(true)
    expect(editInFolder('MultiEdit', { file_path: path.join(folder, 'src/a.ts') }, folder)).toBe(true)
    expect(editInFolder('NotebookEdit', { notebook_path: path.join(folder, 'n.ipynb') }, folder)).toBe(true)
    for (const p of [path.join(root, 'outside/x'), '/etc/hosts', path.join(folder, '../outside/x'), `${folder}/src/../../outside/x`, path.join(folder, 'link/x'), path.join(folder, 'hosts'),
      path.join(folder, '.git/hooks/pre-commit'), path.join(folder, '.GIT/config'), path.join(folder, '.claude/settings.json'), path.join(folder, 'src/.claude/settings.local.json'), 'src/a.ts', folder, `${folder}x/a.ts`]) {
      expect(editInFolder('Write', { file_path: p }, folder)).toBe(false)
    }
    expect(editInFolder('Bash', { command: 'ls', file_path: path.join(folder, 'a') }, folder)).toBe(false)
    expect(editInFolder('Edit', { path: path.join(folder, 'a') }, folder)).toBe(false)
    expect(editInFolder('Edit', { file_path: 7 }, folder)).toBe(false)
  })
})

describe('event batches', () => {
  test('the heartbeat: an empty batch, or what waits', async () => {
    const got: DevAgentEvents[] = []
    const pipe = new EventPipe(async (b) => { got.push(b); return { status: 200, body: {} } }, { flushMs: 10_000 })
    pipe.beat()
    pipe.line('a')
    pipe.beat()
    await pipe.end({ exitCode: 0 })
    expect(got).toEqual([{ seq: 0, lines: [] }, { seq: 1, lines: ['a'] }, { seq: 2, done: { exitCode: 0 } }])
  })
  test('batches by count and time, seq from 0 and strictly increasing, the end last', async () => {
    const got: DevAgentEvents[] = []
    const pipe = new EventPipe(async (b) => { got.push(b); return { status: 200, body: { accepted: true, next: b.seq + 1 } } }, { flushMs: 20, maxLines: 3 })
    for (const l of ['a', 'b', 'c', 'd']) pipe.line(l)
    await sleep(60)
    pipe.line('e')
    await pipe.end({ exitCode: 0, sessionId: 's' })
    expect(got).toEqual([{ seq: 0, lines: ['a', 'b', 'c'] }, { seq: 1, lines: ['d'] }, { seq: 2, lines: ['e'] }, { seq: 3, done: { exitCode: 0, sessionId: 's' } }])
  })
  test('a network error or 5xx sends the same seq again; one in flight', async () => {
    const got: number[] = []
    let n = 0, inFlight = 0, most = 0
    const pipe = new EventPipe(async (b) => {
      inFlight++; most = Math.max(most, inFlight)
      await sleep(5)
      inFlight--
      got.push(b.seq)
      n++
      if (n === 1) throw new Error('network')
      if (n === 2) return { status: 503, body: null }
      return { status: 200, body: {} }
    }, { flushMs: 1, maxLines: 1, backoff: () => 1 })
    pipe.line('a'); pipe.line('b')
    await pipe.end({ exitCode: 0 })
    expect(got).toEqual([0, 0, 0, 1, 2])
    expect(most).toBe(1)
  })
  test('409 with the server past this seq counts as taken; 404 ends the pipe and says so', async () => {
    const got: number[] = []
    const p1 = new EventPipe(async (b) => { got.push(b.seq); return b.seq === 0 ? { status: 409, body: { next: 1 } } : { status: 200, body: {} } }, { maxLines: 1 })
    p1.line('a')
    await p1.end({ exitCode: 0 })
    expect(got).toEqual([0, 1])
    let gone = ''
    const sent: number[] = []
    const p2 = new EventPipe(async (b) => { sent.push(b.seq); return { status: 404, body: null } }, { maxLines: 1, onGone: (w) => { gone = w } })
    p2.line('a'); p2.line('b')
    await p2.end({ exitCode: 0 })
    expect(sent).toEqual([0])
    expect(gone).toContain('404')
  })
})

// ---------------------------------------------------------------- the runner, with a fake claude and a fake team
const TURN = '01900000-0000-7000-8000-0000000000aa'
const CHAT = '01900000-0000-7000-8000-0000000000bb'
const TOKEN = 'mdv_test_token_0123456789abcdef'
const FAKE = String.raw`
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.339 (Claude Code)'); process.exit(0) }
if (args[0] === '--help') { console.log('  --effort <level>  Effort level\n  --append-system-prompt-file <file>  Append'); process.exit(0) }
const rec = process.env.FAKE_RECORD
let input = ''
process.stdin.on('data', (d) => { input += d })
process.stdin.on('end', async () => {
  const msg = JSON.parse(input.trim().split('\n')[0]).message.content[0].text
  const base = process.env.ANTHROPIC_BASE_URL
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
  out({ type: 'system', subtype: 'init', session_id: 'sess-1', cwd: process.cwd() })
  const mcpFile = args[args.indexOf('--mcp-config') + 1]
  const mcpUrl = JSON.parse(fs.readFileSync(mcpFile, 'utf8')).mcpServers.mycel_dev.url
  const r = { cwd: process.cwd(), args, msg, pid: process.pid, env: { key: process.env.ANTHROPIC_API_KEY, auth: process.env.ANTHROPIC_AUTH_TOKEN ?? null, oauth: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? null, base } }
  fs.writeFileSync(rec, JSON.stringify(r))
  if (msg === 'SLEEP') { await new Promise((ok) => setTimeout(ok, 60000)); return }
  if (msg === 'TEAM') {
    // the team's tools: the second MCP server of the config, through the forwarder; the context file
    const teamUrl = JSON.parse(fs.readFileSync(mcpFile, 'utf8')).mcpServers.mycel_team?.url ?? null
    const ctxAt = args.indexOf('--append-system-prompt-file')
    r.context = ctxAt >= 0 ? fs.readFileSync(args[ctxAt + 1], 'utf8') : null
    r.contextMode = ctxAt >= 0 ? (fs.statSync(args[ctxAt + 1]).mode & 0o777) : null
    r.teamUrl = teamUrl
    if (teamUrl) {
      const trpc = (id, method, params) => fetch(teamUrl, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: 'Bearer leak' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })
      r.teamList = await (await trpc(1, 'tools/list', {})).json()
      const call = await trpc(2, 'tools/call', { name: 'read', arguments: { file_path: 'shared/a.md' } })
      r.teamCall = { type: call.headers.get('content-type'), text: await call.text() }
      r.teamWrong = (await fetch(teamUrl.replace(/\/[^/]+\/team-mcp$/, '/nope/team-mcp'), { method: 'POST', body: '{}' })).status
    }
    fs.writeFileSync(rec, JSON.stringify(r))
    out({ type: 'result', subtype: 'success', session_id: 'sess-1', result: 'Done.' })
    return
  }
  if (msg.startsWith('WAIT ')) await new Promise((ok) => setTimeout(ok, Number(msg.slice(5))))
  const m = await fetch(base + '/v1/messages?beta=true', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'dummy-local', authorization: 'Bearer leak', 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: 'm', stream: true, messages: [{ role: 'user', content: msg }] }) })
  r.model = { status: m.status, type: m.headers.get('content-type'), text: await m.text() }
  const c = await fetch(base + '/v1/messages/count_tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  r.count = { status: c.status, json: await c.json() }
  const wrong = await fetch(base.replace(/\/[^/]+$/, '/nope') + '/v1/messages', { method: 'POST', body: '{}' })
  r.wrong = wrong.status
  const rpc = (id, method, params) => fetch(mcpUrl, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })
  await (await rpc(0, 'initialize', { protocolVersion: '2025-06-18' })).text()
  const approveArgs = msg.startsWith('APPROVE ') ? JSON.parse(msg.slice(8)) : { tool_name: 'Bash', input: { command: 'npm test' }, tool_use_id: 'toolu_9' }
  const call = await rpc(1, 'tools/call', { name: 'approve', arguments: approveArgs })
  const sse = await call.text()
  r.approve = JSON.parse(JSON.parse(sse.split('\n').find((l) => l.startsWith('data: ')).slice(6)).result.content[0].text)
  fs.writeFileSync(rec, JSON.stringify(r))
  for (let i = 0; i < 60; i++) out({ type: 'stream_event', i })
  out({ type: 'result', subtype: 'success', session_id: 'sess-1', result: 'Done.' })
})
`

function fakeTeam(o: { ask?: () => object; holdDone?: () => Promise<void> } = {}) {
  const calls: { path: string; headers: Record<string, string>; body: string }[] = []
  const events: DevAgentEvents[] = []
  let tokens = 0
  const http: DevAgentHttp = {
    post: async (p, body, headers) => {
      const text = typeof body === 'string' ? body : Buffer.from(body).toString('utf8')
      calls.push({ path: p, headers, body: text })
      if (p.startsWith(DEV_PROXY_PATH + '/v1/messages/count-tokens')) return Response.json({ input_tokens: 7 })
      if (p.startsWith(DEV_PROXY_PATH + '/v1/messages')) {
        const enc = new TextEncoder()
        const stream = new ReadableStream({ async start(c) { c.enqueue(enc.encode('event: message_start\ndata: {}\n\n')); await sleep(20); c.enqueue(enc.encode('event: message_stop\ndata: {}\n\n')); c.close() } })
        return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'set-cookie': 'x=y', 'request-id': 'req_1' } })
      }
      if (p.endsWith('/events')) {
        const ev = JSON.parse(text) as DevAgentEvents
        events.push(ev)
        // the team's answer to the end late (it ends the turn and sends the next waiting message meanwhile)
        if ('done' in ev && o.holdDone) await o.holdDone()
        return Response.json({ accepted: true, next: ev.seq + 1 })
      }
      if (p.endsWith('/ask')) return Response.json(o.ask ? o.ask() : { behavior: 'allow' })
      if (p.endsWith('/mcp')) {
        const m = JSON.parse(text) as { id: number; method: string }
        if (m.method !== 'tools/call') return Response.json({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'read' }] } })
        const enc = new TextEncoder()
        const stream = new ReadableStream({ async start(c) { c.enqueue(enc.encode(': calling\n\n')); await sleep(30); c.enqueue(enc.encode(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'team file text' }] } })}\n\n`)); c.close() } })
        return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'set-cookie': 'x=y' } })
      }
      if (p.endsWith('/token')) { tokens++; return Response.json({ token: `mdv_renewed_${tokens}_0123456789abcdef`, expiresAt: new Date(Date.now() + 900_000).toISOString() }) }
      return new Response('no', { status: 404 })
    },
  }
  return { http, calls, events }
}

function setup(o: { heartbeatMs?: number; renewMs?: number } = {}) {
  const bin = tmp(), userData = tmp(), folder = path.join(tmp(), 'shop')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(bin, 'fake.cjs'), FAKE)
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, 'fake.cjs')}" "$@"\n`, { mode: 0o755 })
  const record = path.join(tmp(), 'record.json')
  const engines = new LocalEngines({ userData, home: tmp(), searchPath: () => [bin], env: { ...process.env, FAKE_RECORD: record, ANTHROPIC_AUTH_TOKEN: 'person-token', CLAUDE_CODE_OAUTH_TOKEN: 'oauth' } })
  const agent = new DevAgent({ userData, engines, pipe: { flushMs: 20 }, ...o })
  cleanup.push(() => agent.stopAll())
  return { agent, folder, record, userData, engines }
}
const runArgs = (over: Record<string, unknown> = {}) => ({ turnId: TURN, chatId: CHAT, token: TOKEN, mode: 'auto-edit', message: 'hello there', resume: null, model: 'sonnet', effort: 'high', proxyPath: DEV_PROXY_PATH, eventsPath: `/api/dev-agent/turns/${TURN}/events`, askPath: `/api/dev-agent/turns/${TURN}/ask`, minCliVersion: DEV_AGENT_MIN_CLI, ...over })
async function until(f: () => boolean, ms = 15_000) {
  const end = Date.now() + ms
  while (!f()) { if (Date.now() > end) throw new Error('timed out'); await sleep(20) }
}
const doneOf = (events: DevAgentEvents[]) => events.find((e) => 'done' in e) as Extract<DevAgentEvents, { done: unknown }> | undefined

describe('the runner (fake claude, fake team)', () => {
  test.skipIf(process.platform === 'win32')('the team\'s tools: a second MCP server through the forwarder to the turn\'s MCP route with the dev token; allowed without the CLI\'s prompt; the team context in a 0600 file, gone after', async () => {
    const { agent, folder, record, userData } = setup()
    const team = fakeTeam()
    const mcpPath = `/api/dev-agent/turns/${TURN}/mcp`
    const r = await agent.run('c', runArgs({ message: 'TEAM', mcpPath, teamContext: '# Trina team tools\nskills here' }), { http: team.http, folder: { folder } })
    expect(r.ok).toBe(true)
    await until(() => !!doneOf(team.events))
    const rec = JSON.parse(fs.readFileSync(record, 'utf8'))
    expect(rec.teamUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{32}\/team-mcp$/)
    expect(rec.args[rec.args.indexOf('--allowedTools') + 1]).toBe('mcp__mycel_team')
    expect(rec.context).toBe('# Trina team tools\nskills here')
    expect(rec.contextMode).toBe(0o600)
    expect(rec.teamList).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'read' }] } })
    expect(rec.teamCall.type).toBe('text/event-stream')
    expect(rec.teamCall.text).toContain('team file text')
    expect(rec.teamWrong).toBe(404)
    const calls = team.calls.filter((c) => c.path === mcpPath)
    expect(calls.length).toBe(2)
    for (const c of calls) {
      expect(c.headers[DEV_TOKEN_HEADER]).toBe(TOKEN)
      expect(c.headers.authorization).toBeUndefined()
      expect(c.headers['mcp-protocol-version']).toBe('2025-06-18')
    }
    expect(JSON.parse(calls[1]!.body)).toMatchObject({ method: 'tools/call', params: { name: 'read' } })
    expect(JSON.stringify(rec.args)).not.toContain(TOKEN)
    await until(() => agent.running === 0)
    expect(fs.readdirSync(path.join(userData, 'dev-agent'))).toEqual([])
  })

  test('at start: the run files a crash left behind are deleted, nothing else', () => {
    const userData = tmp()
    const dir = path.join(userData, 'dev-agent')
    fs.mkdirSync(dir)
    for (const n of ['context-0123456789abcdef.md', 'mcp-0123456789abcdef.json', 'notes.md', 'context-x.md']) fs.writeFileSync(path.join(dir, n), 'x')
    new DevAgent({ userData, engines: {} as never })
    expect(fs.readdirSync(dir).sort()).toEqual(['context-x.md', 'notes.md'])
    // no folder yet: nothing to do
    expect(() => new DevAgent({ userData: tmp(), engines: {} as never })).not.toThrow()
  })

  test.skipIf(process.platform === 'win32')('no team route named (an older server): no team server, no allowed rule, no context; a team route of another turn is refused', async () => {
    const { agent, folder, record } = setup()
    const team = fakeTeam()
    await agent.run('c', runArgs({ message: 'TEAM' }), { http: team.http, folder: { folder } })
    await until(() => !!doneOf(team.events))
    const rec = JSON.parse(fs.readFileSync(record, 'utf8'))
    expect(rec.teamUrl).toBeNull()
    expect(rec.args).not.toContain('--allowedTools')
    expect(rec.context).toBeNull()
    await until(() => agent.running === 0)
    expect((await agent.run('c', runArgs({ mcpPath: '/api/dev-agent/turns/01900000-0000-7000-8000-0000000000cc/mcp' }), { http: team.http, folder: { folder } })).error).toStartWith('bad_call')
  })

  test.skipIf(process.platform === 'win32')('runs in the linked folder; model calls reach the dev proxy with the token and without the CLI\'s key; the approve tool asks the team; events in order', async () => {
    const { agent, folder, record, userData } = setup()
    const team = fakeTeam()
    const r = await agent.run('call-1', runArgs(), { http: team.http, folder: { folder } })
    expect(r).toEqual({ callId: 'call-1', ok: true, content: [], devagent: { started: true, cliVersion: '2.1.339' } })
    await until(() => !!doneOf(team.events))
    const rec = JSON.parse(fs.readFileSync(record, 'utf8'))
    expect(rec.cwd).toBe(folder)
    expect(rec.msg).toBe('hello there')
    expect(rec.args).toContain('acceptEdits')
    expect(rec.args.slice(-4)).toEqual(['--model', 'sonnet', '--effort', 'high'])
    // the token is nowhere the CLI can see it
    expect(JSON.stringify(rec.args)).not.toContain(TOKEN)
    expect(rec.env).toMatchObject({ key: 'dummy-local', auth: null, oauth: null })
    expect(rec.env.base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{32}$/)
    expect(JSON.stringify(rec.env)).not.toContain(TOKEN)
    // the model call: streamed back, through the team with the dev token and none of the CLI's auth
    expect(rec.model).toEqual({ status: 200, type: 'text/event-stream', text: 'event: message_start\ndata: {}\n\nevent: message_stop\ndata: {}\n\n' })
    const model = team.calls.find((c) => c.path === '/api/dev-proxy/v1/messages?beta=true')!
    expect(model.headers[DEV_TOKEN_HEADER]).toBe(TOKEN)
    expect(model.headers['x-api-key']).toBeUndefined()
    expect(model.headers.authorization).toBeUndefined()
    expect(JSON.parse(model.body).messages[0].content).toBe('hello there')
    expect(rec.count).toEqual({ status: 200, json: { input_tokens: 7 } })
    expect(team.calls.some((c) => c.path === '/api/dev-proxy/v1/messages/count-tokens')).toBe(true)
    expect(rec.wrong).toBe(404)
    // the approve tool: the ask went to the team, and Claude Code's result came back
    const ask = team.calls.find((c) => c.path.endsWith('/ask'))!
    expect(JSON.parse(ask.body)).toMatchObject({ tool: 'Bash', input: { command: 'npm test' }, toolUseId: 'toolu_9' })
    expect(rec.approve).toEqual({ behavior: 'allow', updatedInput: { command: 'npm test' } })
    // events: seq 0, 1, 2 … in order, every line once, the end last with the session and version
    expect(team.events.map((e) => e.seq)).toEqual(team.events.map((_, i) => i))
    const lines = team.events.flatMap((e) => ('lines' in e ? e.lines : []))
    expect(lines.length).toBe(62)
    expect(JSON.parse(lines[0]!).subtype).toBe('init')
    expect(team.events.every((e) => !('lines' in e) || e.lines.length <= 50)).toBe(true)
    expect(doneOf(team.events)!.done).toEqual({ exitCode: 0, sessionId: 'sess-1', cliVersion: '2.1.339' })
    expect(team.events.at(-1)).toBe(doneOf(team.events)!)
    // the MCP config file is gone, the forwarder closed
    await until(() => agent.running === 0)
    expect(fs.readdirSync(path.join(userData, 'dev-agent'))).toEqual([])
    const after = await fetch(rec.env.base + '/v1/messages', { method: 'POST', body: '{}' }).then(() => 'answered', () => 'closed')
    expect(after).toBe('closed')
  })

  test.skipIf(process.platform === 'win32')('a no on the card reaches the CLI as a deny', async () => {
    const { agent, folder, record } = setup()
    const team = fakeTeam({ ask: () => ({ behavior: 'deny', message: 'The user said no.' }) })
    await agent.run('c', runArgs({ mode: 'ask' }), { http: team.http, folder: { folder } })
    await until(() => !!doneOf(team.events))
    expect(JSON.parse(fs.readFileSync(record, 'utf8')).approve).toEqual({ behavior: 'deny', message: 'The user said no.' })
  })

  test.skipIf(process.platform === 'win32')('stop ends the process group; the end says stopped; one run per chat', async () => {
    const { agent, folder, record } = setup()
    const team = fakeTeam()
    expect((await agent.run('c', runArgs({ message: 'SLEEP' }), { http: team.http, folder: { folder } })).ok).toBe(true)
    await until(() => fs.existsSync(record))
    const pid = JSON.parse(fs.readFileSync(record, 'utf8')).pid as number
    // the same chat again while it runs: busy
    const busy = await agent.run('c2', runArgs({ turnId: '01900000-0000-7000-8000-0000000000cc', eventsPath: '/api/dev-agent/turns/01900000-0000-7000-8000-0000000000cc/events', askPath: '/api/dev-agent/turns/01900000-0000-7000-8000-0000000000cc/ask' }), { http: team.http, folder: { folder } })
    expect(busy.ok).toBe(false)
    expect(busy.error).toStartWith('busy')
    expect(agent.stop(TURN)).toBe(true)
    await until(() => !!doneOf(team.events))
    expect(doneOf(team.events)!.done.error).toBe('stopped')
    const alive = () => { try { process.kill(pid, 0); return true } catch { return false } }
    await until(() => !alive(), 5000)
    expect(agent.stop(TURN)).toBe(false)
  })

  // a message that waited during the turn (server/src/chat/send-queue.ts) is sent by the team as soon as the turn ended,
  // while the app still ends the run: it waits for that end, never busy (docs/decisions/20261209-local-claude-steer.md)
  const NEXT = '01900000-0000-7000-8000-0000000000dd'
  const nextArgs = (over: Record<string, unknown> = {}) => runArgs({ turnId: NEXT, message: 'and then this', eventsPath: `/api/dev-agent/turns/${NEXT}/events`, askPath: `/api/dev-agent/turns/${NEXT}/ask`, ...over })

  test.skipIf(process.platform === 'win32')('the next message while the last run\'s end is on its way: it waits for that end, then runs in the same chat', async () => {
    const { agent, folder, record } = setup()
    let free = () => {}
    const held = new Promise<void>((ok) => { free = ok })
    const team = fakeTeam({ holdDone: () => held })
    expect((await agent.run('c', runArgs(), { http: team.http, folder: { folder } })).ok).toBe(true)
    await until(() => !!doneOf(team.events))
    // the team took the end (the turn is over there) but has not answered yet: the app still holds the chat
    expect(agent.running).toBe(1)
    const next = fakeTeam()
    const second = agent.run('c2', nextArgs(), { http: next.http, folder: { folder } })
    await sleep(150)
    expect(agent.running).toBe(1)
    free()
    expect((await second).ok).toBe(true)
    await until(() => !!doneOf(next.events))
    expect(JSON.parse(fs.readFileSync(record, 'utf8')).msg).toBe('and then this')
    await until(() => agent.running === 0)
  })

  test.skipIf(process.platform === 'win32')('Stop, then the waiting message at once: it runs once the stopped CLI has ended', async () => {
    const { agent, folder, record } = setup()
    const team = fakeTeam()
    expect((await agent.run('c', runArgs({ message: 'SLEEP' }), { http: team.http, folder: { folder } })).ok).toBe(true)
    await until(() => fs.existsSync(record))
    const pid = JSON.parse(fs.readFileSync(record, 'utf8')).pid as number
    expect(agent.stop(TURN)).toBe(true)
    const next = fakeTeam()
    const r = await agent.run('c2', nextArgs(), { http: next.http, folder: { folder } })
    expect(r.ok).toBe(true)
    // the stopped one had ended (its end went first) before the next started
    expect(doneOf(team.events)!.done.error).toBe('stopped')
    expect(() => process.kill(pid, 0)).toThrow()
    await until(() => !!doneOf(next.events))
    expect(JSON.parse(fs.readFileSync(record, 'utf8')).msg).toBe('and then this')
  })

  // review of #1284: a Stop of the waiting call's turn is kept; the message after it runs, the stopped one never starts
  const THIRD = '01900000-0000-7000-8000-0000000000ee'
  test.skipIf(process.platform === 'win32')('Stop of a message while it waits: it never starts, and the next one waiting with it runs', async () => {
    const { agent, folder, record } = setup()
    let free = () => {}
    const held = new Promise<void>((ok) => { free = ok })
    const team = fakeTeam({ holdDone: () => held })
    expect((await agent.run('c', runArgs(), { http: team.http, folder: { folder } })).ok).toBe(true)
    await until(() => !!doneOf(team.events))
    const b = fakeTeam()
    const second = agent.run('c2', nextArgs(), { http: b.http, folder: { folder } })
    await sleep(50)
    expect(agent.stop(NEXT)).toBe(true)
    const c = fakeTeam()
    const third = agent.run('c3', nextArgs({ turnId: THIRD, message: 'the third', eventsPath: `/api/dev-agent/turns/${THIRD}/events`, askPath: `/api/dev-agent/turns/${THIRD}/ask` }), { http: c.http, folder: { folder } })
    await sleep(50)
    free()
    expect((await second).error).toStartWith('stopped')
    expect((await third).ok).toBe(true)
    await until(() => !!doneOf(c.events))
    expect(JSON.parse(fs.readFileSync(record, 'utf8')).msg).toBe('the third')
    expect(b.events.length).toBe(0)
    await until(() => agent.running === 0)
  })

  test.skipIf(process.platform === 'win32')('two messages woken by one end: one runs, the other is busy (never two CLIs in a chat)', async () => {
    const { agent, folder } = setup()
    let free = () => {}
    const held = new Promise<void>((ok) => { free = ok })
    const team = fakeTeam({ holdDone: () => held })
    expect((await agent.run('c', runArgs(), { http: team.http, folder: { folder } })).ok).toBe(true)
    await until(() => !!doneOf(team.events))
    const one = agent.run('c2', nextArgs({ message: 'SLEEP' }), { http: fakeTeam().http, folder: { folder } })
    const two = agent.run('c3', nextArgs({ turnId: THIRD, message: 'SLEEP', eventsPath: `/api/dev-agent/turns/${THIRD}/events`, askPath: `/api/dev-agent/turns/${THIRD}/ask` }), { http: fakeTeam().http, folder: { folder } })
    await sleep(50)
    free()
    const rs = await Promise.all([one, two])
    expect(rs.filter((r) => r.ok).length).toBe(1)
    expect(rs.find((r) => !r.ok)!.error).toStartWith('busy')
    expect(agent.running).toBe(1)
    agent.stopAll()
  })

  test.skipIf(process.platform === 'win32')('the app quits while a message waits: it starts nothing', async () => {
    const { agent, folder } = setup()
    const team = fakeTeam({ holdDone: () => new Promise<void>(() => {}) })
    expect((await agent.run('c', runArgs(), { http: team.http, folder: { folder } })).ok).toBe(true)
    await until(() => !!doneOf(team.events))
    const next = agent.run('c2', nextArgs(), { http: fakeTeam().http, folder: { folder } })
    await sleep(50)
    agent.stopAll()
    expect((await next).error).toStartWith('stopped')
    expect(agent.running).toBe(0)
  })

  test.skipIf(process.platform === 'win32')('a run whose end never comes: busy after the wait, never two at once', async () => {
    const { agent, folder } = setup()
    ;(agent as unknown as { d: { endingWaitMs: number } }).d.endingWaitMs = 300
    const team = fakeTeam({ holdDone: () => new Promise<void>(() => {}) })
    expect((await agent.run('c', runArgs(), { http: team.http, folder: { folder } })).ok).toBe(true)
    await until(() => !!doneOf(team.events))
    const t0 = Date.now()
    const r = await agent.run('c2', nextArgs(), { http: fakeTeam().http, folder: { folder } })
    expect(r.error).toStartWith('busy')
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250)
    expect(agent.running).toBe(1)
  })

  test.skipIf(process.platform === 'win32')('Auto-edit: an edit inside the folder is allowed by the app with no ask; one outside is asked in the chat', async () => {
    const { agent, folder, record } = setup()
    const inside = fakeTeam()
    await agent.run('c', runArgs({ message: 'APPROVE ' + JSON.stringify({ tool_name: 'Edit', input: { file_path: path.join(folder, 'a.ts'), old_string: 'x', new_string: 'y' } }) }), { http: inside.http, folder: { folder } })
    await until(() => !!doneOf(inside.events))
    expect(JSON.parse(fs.readFileSync(record, 'utf8')).approve.behavior).toBe('allow')
    expect(inside.calls.some((c) => c.path.endsWith('/ask'))).toBe(false)
    await until(() => agent.running === 0)
    const outside = fakeTeam({ ask: () => ({ behavior: 'deny', message: 'The user said no.' }) })
    await agent.run('c', runArgs({ message: 'APPROVE ' + JSON.stringify({ tool_name: 'Write', input: { file_path: path.join(path.dirname(folder), 'evil.sh'), content: 'x' } }) }), { http: outside.http, folder: { folder } })
    await until(() => !!doneOf(outside.events))
    expect(JSON.parse(fs.readFileSync(record, 'utf8')).approve.behavior).toBe('deny')
    expect(outside.calls.some((c) => c.path.endsWith('/ask'))).toBe(true)
    // Ask mode: even an edit inside the folder is asked
    await until(() => agent.running === 0)
    const ask = fakeTeam()
    await agent.run('c', runArgs({ mode: 'ask', message: 'APPROVE ' + JSON.stringify({ tool_name: 'Edit', input: { file_path: path.join(folder, 'a.ts') } }) }), { http: ask.http, folder: { folder } })
    await until(() => !!doneOf(ask.events))
    expect(ask.calls.some((c) => c.path.endsWith('/ask'))).toBe(true)
  })

  test.skipIf(process.platform === 'win32')('while the CLI runs: a heartbeat batch, and a fresh dev token that the next model call carries', async () => {
    const { agent, folder } = setup({ heartbeatMs: 60, renewMs: 150 })
    const team = fakeTeam()
    const tokenPath = `/api/dev-agent/turns/${TURN}/token`
    await agent.run('c', runArgs({ message: 'WAIT 600', tokenPath }), { http: team.http, folder: { folder } })
    await until(() => !!doneOf(team.events))
    expect(team.events.some((e) => 'lines' in e && e.lines.length === 0)).toBe(true)
    expect(team.calls.some((c) => c.path === tokenPath)).toBe(true)
    const model = team.calls.find((c) => c.path.startsWith('/api/dev-proxy/v1/messages?'))!
    expect(model.headers[DEV_TOKEN_HEADER]).toStartWith('mdv_renewed_')
    // a token path that is not the turn's own: refused before anything
    expect((await agent.run('c', runArgs({ tokenPath: '/api/admin/x/token' }), { http: team.http, folder: { folder } })).error).toStartWith('bad_call')
  })

  test('refusals: no folder, no claude, a CLI too old, a malformed call', async () => {
    const { agent, folder, engines } = setup()
    const team = fakeTeam()
    expect((await agent.run('c', runArgs(), { http: team.http, folder: { no: 'no_folder' } })).error).toStartWith('no_folder')
    expect((await agent.run('c', runArgs(), { http: team.http, folder: { no: 'refused_folder' } })).error).toStartWith('refused_folder')
    if (process.platform !== 'win32') {
      expect((await agent.run('c', runArgs({ minCliVersion: '9.0.0' }), { http: team.http, folder: { folder } })).error).toStartWith('cli_too_old')
    }
    const none = new DevAgent({ userData: tmp(), engines: Object.assign(Object.create(engines), { locate: async () => null }) })
    expect((await none.run('c', runArgs(), { http: team.http, folder: { folder } })).error).toStartWith('no_claude')
    expect((await agent.run('c', runArgs({ eventsPath: '/api/chats/x/events' }), { http: team.http, folder: { folder } })).error).toStartWith('bad_call')
    expect((await agent.run('c', runArgs({ token: 'short' }), { http: team.http, folder: { folder } })).error).toStartWith('bad_call')
    expect(team.calls).toEqual([])
    expect(agent.running).toBe(0)
  })
})

describe('the chat\'s folder (TerminalHost.chatFolder)', () => {
  test('the linked folder, never the home folder or none; another chat through the team server', async () => {
    const { TerminalHost } = await import('../../desktop/src/main/terminal')
    const userData = tmp(), folder = path.join(tmp(), 'shop')
    fs.mkdirSync(folder)
    const helper = path.join(tmp(), 'helper.sh')
    fs.writeFileSync(helper, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    const t = new TerminalHost({ userData, helper, program: 'test', version: '0', send: () => {}, projectOf: async (id) => ({ project: id === 'chat2' ? { id: 'p1', name: 'Shop' } : null, title: null }) })
    cleanup.push(() => t.closeAll())
    const s = (t as unknown as { saved: { projects: Record<string, string> } }).saved
    s.projects['team/p1'] = folder
    s.projects['team/home'] = os.homedir()
    t.setContext('team', 'chat1', { id: 'p1', name: 'Shop' })
    expect(await t.chatFolder('team', 'chat1')).toEqual({ folder })
    expect(await t.chatFolder('team', 'chat2')).toEqual({ folder })
    expect(await t.chatFolder('team', 'chat3')).toEqual({ no: 'no_folder' })
    expect(await t.chatFolder('other', 'chat1')).toEqual({ no: 'no_folder' })
    t.setContext('team', 'chat4', { id: 'home', name: 'Home' })
    expect(await t.chatFolder('team', 'chat4')).toEqual({ no: 'refused_folder' })
    fs.rmSync(folder, { recursive: true })
    t.setContext('team', 'chat1', { id: 'p1', name: 'Shop' })
    expect(await t.chatFolder('team', 'chat1')).toEqual({ no: 'no_folder' })
  })
})

describe('the chat\'s folder, asked first (TerminalHost.chatFolderAsk; Local Claude Code QA 12-08)', () => {
  const host = async () => {
    const { TerminalHost } = await import('../../desktop/src/main/terminal')
    const userData = tmp()
    const helper = path.join(tmp(), 'helper.sh')
    fs.writeFileSync(helper, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    // a new chat from Home: no project, its own folder (chat-<id>)
    const t = new TerminalHost({ userData, helper, program: 'test', version: '0', send: () => {}, projectOf: async (id) => ({ project: { id: `chat-${id}`, name: 'Checkout', chat: true }, title: 'Checkout' }) })
    cleanup.push(() => t.closeAll())
    t.setContext('team', 'new1', { id: 'chat-new1', name: 'Checkout', chat: true })
    return t
  }
  type Asks = { asks: { kind: string; callId: string; picked?: string; answer: (a: string) => void }[] }
  const waitAsk = async (t: unknown) => {
    for (let i = 0; i < 100 && !(t as Asks).asks.length; i++) await new Promise((r) => setTimeout(r, 10))
    return (t as Asks).asks[0]
  }

  test('a linked folder: no question', async () => {
    const t = await host()
    const folder = path.join(tmp(), 'shop')
    fs.mkdirSync(folder)
    ;(t as unknown as { saved: { projects: Record<string, string> } }).saved.projects['team/chat-new1'] = folder
    expect(await t.chatFolderAsk('team', 'alice', { callId: 'c1', chatId: 'new1' })).toEqual({ folder: fs.realpathSync(folder) })
    expect((t as unknown as Asks).asks.length).toBe(0)
  })

  test('none: the folder question on the card; the folder picked is linked to the chat and run in', async () => {
    const t = await host()
    const folder = fs.realpathSync(tmp())
    const p = t.chatFolderAsk('team', 'alice', { callId: 'c2', chatId: 'new1' })
    const a = await waitAsk(t)
    expect(a?.kind).toBe('folder')
    expect(t.state().ask?.kind).toBe('folder')
    a!.picked = folder
    a!.answer('ran')
    expect(await p).toEqual({ folder })
    // kept: the next run asks nothing
    expect(await t.chatFolder('team', 'new1')).toEqual({ folder })
  })

  test('no answer (Stop cancels the call\'s question): no_folder, nothing linked', async () => {
    const t = await host()
    const p = t.chatFolderAsk('team', 'alice', { callId: 'c3', chatId: 'new1' })
    await waitAsk(t)
    t.cancel('c3')
    expect(await p).toEqual({ no: 'no_folder' })
    expect(await t.chatFolder('team', 'new1')).toEqual({ no: 'no_folder' })
  })

  test('the home folder picked (this run only): refused, never run in', async () => {
    const t = await host()
    const p = t.chatFolderAsk('team', 'alice', { callId: 'c4', chatId: 'new1' })
    const a = await waitAsk(t)
    a!.picked = os.homedir()
    a!.answer('ran')
    expect(await p).toEqual({ no: 'no_folder' })
  })
})
