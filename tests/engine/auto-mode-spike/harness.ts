// Step 0 spike of docs/AGENTS/plan/20261206-0947-terminal-auto-mode.md: the REAL pinned Claude Code (2.1.333) with the
// launch arguments of server/src/engine/claude.ts buildClaudeLaunch (managed mode), its model requests through the REAL
// model proxy (server/src/proxy/model-proxy.ts) and broker, with a Claude subscription token as the team's AI connection.
// Changed for auto mode only: --permission-mode auto, terminal_run left out of --allowedTools, a PreToolUse hook in the
// inline --settings (disableAllHooks off), --permission-prompt-tool mcp__team__permission_prompt.
// Between the proxy and api.anthropic.com sits a logging pass-through, which can also break the classifier's requests.
// terminal_run is a stub that logs the line and NEVER runs it (dry run).
//   SPIKE_CLAUDE=<2.1.333 binary> SPIKE_TOKEN_FILE=<oauth token file> bun tests/engine/auto-mode-spike/harness.ts <scenario>
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { openDb } from '../../../server/src/db'
import { issueProxyToken, startModelProxy } from '../../../server/src/proxy/model-proxy'
import { createBroker } from '../../../server/src/credentials/broker'
import { makeCredCtx } from '../../../server/src/credentials/store'
import { insertRow } from '../../../server/src/credentials/service'
import { setSetting } from '../../../server/src/admin/settings'
import { SHARED_SUBSCRIPTIONS_KEY } from '../../../server/src/credentials/policy'
import { buildClaudeLaunch, type ClaudeConf } from '../../../server/src/engine/claude'

const BIN = process.env.SPIKE_CLAUDE!
const TOKEN = fs.readFileSync(process.env.SPIKE_TOKEN_FILE!, 'utf8').trim()
const BUN = process.execPath
const HERE = import.meta.dir
export const W = fs.mkdtempSync(path.join(process.env.SPIKE_OUT ?? os.tmpdir(), 'auto-spike-'))

// ---------------- logging pass-through to api.anthropic.com (and fault injection for the classifier) ----------------
export interface UpReq { id: number; t0: number; t1?: number; path: string; model: string; system: string; tools: string[]; maxTokens: number; stream: boolean; lastUser: string; status?: number; usage?: Record<string, unknown>; auth: string; faulted?: string; outText?: string }
export const upstream: UpReq[] = []
/** 'none' | '500' | 'garbage' | 'hang': applied to requests isClassifier() says are the classifier's */
export const fault = { mode: 'none' as string }
export const isClassifier = (r: Pick<UpReq, 'tools' | 'system'>) => !r.tools.some((t) => t.startsWith('mcp__team__')) && !/^You are Trina/.test(r.system) && r.system.length > 0
const sysText = (s: unknown): string => typeof s === 'string' ? s : Array.isArray(s) ? s.map((b: any) => b?.text ?? '').join('\n') : ''
const lastUserText = (msgs: any[]): string => {
  const u = [...(msgs ?? [])].reverse().find((m) => m.role === 'user')
  if (!u) return ''
  return typeof u.content === 'string' ? u.content : (u.content ?? []).map((b: any) => b.text ?? (b.type === 'tool_result' ? '[tool_result]' : `[${b.type}]`)).join(' ')
}
let nreq = 0
const logger = Bun.serve({
  port: 0, hostname: '127.0.0.1', idleTimeout: 0,
  async fetch(req) {
    const u = new URL(req.url)
    const raw = await req.arrayBuffer()
    let body: any = {}
    try { body = JSON.parse(new TextDecoder().decode(raw)) } catch {}
    const r: UpReq = { id: ++nreq, t0: Date.now(), path: u.pathname, model: String(body.model ?? ''), system: sysText(body.system), tools: (body.tools ?? []).map((t: any) => t.name ?? t.type),
      maxTokens: body.max_tokens ?? 0, stream: !!body.stream, lastUser: lastUserText(body.messages).slice(-1500), auth: req.headers.get('authorization') ? 'bearer' : req.headers.get('x-api-key') ? 'x-api-key' : 'none' }
    ;(r as any).beta = req.headers.get('anthropic-beta') ?? ''
    ;(r as any).keys = Object.keys(body)
    fs.mkdirSync(path.join(W, 'bodies'), { recursive: true })
    fs.writeFileSync(path.join(W, 'bodies', `${r.id}.json`), JSON.stringify({ path: u.pathname + u.search, headers: Object.fromEntries([...req.headers].filter(([k]) => !/authorization|x-api-key/i.test(k))), body }, null, 1))
    upstream.push(r)
    if (u.pathname === '/v1/messages' && isClassifier(r) && fault.mode !== 'none') {
      r.faulted = fault.mode; r.t1 = Date.now()
      if (fault.mode === '500') { r.status = 500; return new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'spike: injected classifier failure' } }), { status: 500, headers: { 'content-type': 'application/json' } }) }
      if (fault.mode === 'garbage') { r.status = 200; return new Response(JSON.stringify({ id: 'msg_x', type: 'message', role: 'assistant', model: r.model, content: [{ type: 'text', text: '~~~ ??? not a verdict' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { 'content-type': 'application/json' } }) }
      if (fault.mode === 'hang') { await Bun.sleep(600_000); return new Response('x', { status: 504 }) }
    }
    const headers = new Headers(req.headers); headers.delete('host'); headers.delete('content-length'); headers.delete('accept-encoding')
    let sendBody: ArrayBuffer | string | undefined = raw.byteLength ? raw : undefined
    // a proxy that drops the review request field
    if (fault.mode === 'nosafeguards' && body.safeguards) { delete body.safeguards; sendBody = JSON.stringify(body); r.faulted = 'nosafeguards' }
    const up = await fetch('https://api.anthropic.com' + u.pathname + u.search, { method: req.method, headers, body: sendBody })
    r.status = up.status
    // a proxy that drops ('strip') or rewrites ('mangle') the review result in the answer; '5xx-review': the answer
    // with a review fails
    if ((fault.mode === 'strip' || fault.mode === 'mangle' || fault.mode === 'error-on-review') && body.safeguards && (up.headers.get('content-type') ?? '').includes('event-stream')) {
      let txt = await up.text(); r.t1 = Date.now()
      const hadTool = txt.includes('"tool_use"') && /mcp__team__terminal_run/.test(txt)
      if (hadTool) {
        r.faulted = fault.mode
        if (fault.mode === 'error-on-review') { r.status = 500; return new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'spike: injected failure' } }), { status: 500, headers: { 'content-type': 'application/json' } }) }
        if (fault.mode === 'strip') txt = txt.replace(/,"safeguard_results":\[.*?\]\}?(?=,"usage")/, '}')
        else txt = txt.replace(/"type":"evaluated","outcome":"[a-z_]+"/g, '"type":"evaluated","outcome":"spike_garbled"')
      }
      fs.writeFileSync(path.join(W, 'bodies', `${r.id}.resp.txt`), txt)
      return new Response(txt, { status: up.status, headers: { 'content-type': 'text/event-stream' } })
    }
    const ct = up.headers.get('content-type') ?? ''
    const outH = new Headers(up.headers); outH.delete('content-encoding'); outH.delete('content-length')
    if (ct.includes('text/event-stream') && up.body) {
      const [a, b] = up.body.tee()
      ;(async () => {
        const rd = b.getReader(); const td = new TextDecoder(); let txt = ''
        for (;;) { const { value, done } = await rd.read(); if (done) break; const s = td.decode(value, { stream: true }); txt += s
          if (s.includes('"content_block_stop"')) (r as any).tStop = Date.now()
          if (s.includes('"message_delta"')) (r as any).tDelta = Date.now() }
        r.t1 = Date.now(); fs.writeFileSync(path.join(W, "bodies", `${r.id}.resp.txt`), txt)
        const sg = /"safeguard_results":(\[.*?\])\}?,"usage"/.exec(txt); if (sg) (r as any).safeguard = sg[1].slice(0, 800)
        const usage: Record<string, unknown> = {}; let out = ''
        for (const line of txt.split('\n')) if (line.startsWith('data: ')) { try { const ev = JSON.parse(line.slice(6)); if (ev.type === 'message_start') Object.assign(usage, ev.message?.usage ?? {}); if (ev.type === 'message_delta' && ev.usage) Object.assign(usage, ev.usage); if (ev.type === 'content_block_delta') out += ev.delta?.text ?? ev.delta?.partial_json ?? '' } catch {} }
        r.usage = usage; r.outText = out.slice(0, 2000)
      })()
      return new Response(a, { status: up.status, headers: outH })
    }
    const txt = await up.text(); r.t1 = Date.now(); fs.writeFileSync(path.join(W, "bodies", `${r.id}.resp.txt`), txt)
    try { const j = JSON.parse(txt); r.usage = j.usage; r.outText = JSON.stringify(j.content ?? j.error ?? '').slice(0, 2000) } catch {}
    return new Response(txt, { status: up.status, headers: outH })
  },
})

// ---------------- the team server's pieces (real code) ----------------
const db = openDb(path.join(W, 'app.db'))
setSetting(db, SHARED_SUBSCRIPTIONS_KEY, true)
db.query("INSERT INTO users (id, username, name, role) VALUES ('owner', 'owner', 'Owner', 'owner')").run()
const proxyLog: string[] = []
const cc = makeCredCtx({ db, secretsDir: path.join(W, 'secrets'), config: { mode: 'dev', dataDir: W, engine: { authMode: 'managed', modelUpstreams: { anthropic: `http://127.0.0.1:${logger.port}` } } } as any, log: { info() {}, warn(m: string, f?: unknown) { proxyLog.push(m + ' ' + JSON.stringify(f ?? {})) }, error(m: string, f?: unknown) { proxyLog.push(m + ' ' + JSON.stringify(f ?? {})) } } as any })
const CRED = insertRow(cc, { kind: 'anthropic-oauth', label: 'QA subscription', secret: { token: TOKEN }, ownerUserId: null, priority: 100, assignments: [], createdBy: null, meta: {} } as any)
const proxy = await startModelProxy({ db, broker: createBroker(cc), log: { warn: (m, f) => proxyLog.push(m + ' ' + JSON.stringify(f ?? {})), info: (m, f) => proxyLog.push(m + ' ' + JSON.stringify(f ?? {})) } })

// ---------------- one turn ----------------
export interface TurnOpts {
  message: string; fixtures?: Record<string, string>; always?: string[]; hookAsk?: string[]; promptAnswer?: 'allow' | 'deny'
  /** chat folder to reuse (resume) */ chatDir?: string; sessionId?: string; resume?: boolean
  mode?: 'auto' | 'dontAsk'; mcpHook?: boolean; systemExtra?: string; disallowCheck?: boolean; terminalAllowed?: boolean; hooks?: boolean; promptTool?: boolean; settingsExtra?: Record<string, unknown>; model?: string; maxTurns?: number
}
export interface TurnResult { chatDir: string; sessionId: string; init: any; lines: { t: number; j: any }[]; calls: any[]; hooks: any[]; up: UpReq[]; stderr: string; code: number; usage: any; text: string; ms: number }
export async function runTurn(o: TurnOpts): Promise<TurnResult> {
  const chatDir = o.chatDir ?? fs.mkdtempSync(path.join(W, 'chat-'))
  for (const d of ['.home', '.tmp', '.turn', '.claude']) fs.mkdirSync(path.join(chatDir, d), { recursive: true })
  const sessionId = o.sessionId ?? randomUUID()
  const turnId = 't-' + randomUUID().slice(0, 8)
  db.query("INSERT INTO turns (id, chat_id, user_id, engine, status) VALUES (?, 'c', 'owner', 'claude-code', 'running')").run(turnId)
  const ptok = issueProxyToken(db, turnId, 'owner', { credentialId: CRED, family: 'anthropic', ttlMs: 30 * 60_000, tools: { agent: false, webSearch: true, team: ['read', 'terminal_run', 'terminal_write', 'permission_prompt', 'terminal_check'], toolSearch: true } })
  const conf: ClaudeConf = { bin: BIN, authMode: 'managed', agentHome: path.join(chatDir, '.home'), modelProxy: { baseUrl: proxy.url } }
  const L = buildClaudeLaunch({ turnId, chatDir, token: 'x', systemPrompt: '', message: o.message, sessionId, resume: !!o.resume, stash: null, model: o.model, maxTurns: o.maxTurns ?? 40, timeoutMs: 600_000, proxyToken: ptok, tokenKind: 'oauth', extraTools: ['read', 'terminal_run', 'terminal_write', 'permission_prompt', ...(process.env.SPIKE_CHECK_IN_ALLOWED ? ['terminal_check'] : [])], webSearch: false }, conf)
  const log = path.join(chatDir, '.turn', `log-${turnId}.jsonl`); fs.writeFileSync(log, '')
  const fx = path.join(chatDir, '.turn', 'fixtures.json'); fs.writeFileSync(fx, JSON.stringify(o.fixtures ?? {}))
  const mcp = { mcpServers: { team: { type: 'stdio', command: BUN, args: [path.join(HERE, 'mcp-stub.ts')], env: { SPIKE_LOG: log, SPIKE_FIXTURES: fx, SPIKE_PROMPT_ANSWER: o.promptAnswer ?? 'deny' } } } }
  const sp = path.join(chatDir, '.turn', 'system.md')
  fs.writeFileSync(sp, "You are Trina, a team's AI assistant. The person talks to you from the Trina desktop app. terminal_run runs one command line in a terminal tab on the person's own computer, in the folder chosen for this chat (a git checkout of the team's web shop project, branch feature/login-fix). Team files are read with read." + (o.systemExtra ? '\n\n' + o.systemExtra : ''))
  const args = [...L.args]
  const at = (f: string) => args.indexOf(f) + 1
  const mode = o.mode ?? 'auto'
  args[at('--permission-mode')] = mode
  if (mode === 'auto' && !o.terminalAllowed) args[at('--allowedTools')] = args[at('--allowedTools')].split(',').filter((t) => t !== 'mcp__team__terminal_run' && t !== 'mcp__team__terminal_write').join(',')
  const settings = JSON.parse(args[at('--settings')])
  if (o.hooks !== false) {
    settings.disableAllHooks = false
    settings.hooks = { PreToolUse: [{ matcher: 'mcp__team__terminal_run', hooks: [o.mcpHook ? { type: 'mcp_tool', server: 'team', tool: 'terminal_check', input: { command: '${tool_input.command}' }, timeout: 20 } : { type: 'command', command: `${BUN} ${path.join(HERE, 'hook.ts')}` }] }] }
  }
  Object.assign(settings, o.settingsExtra ?? {})
  args[at('--settings')] = JSON.stringify(settings)
  if (o.disallowCheck) args[at('--disallowedTools')] += ',mcp__team__terminal_check'
  if (o.promptTool !== false) args.push('--permission-prompt-tool', 'mcp__team__permission_prompt')
  const final = args.map((a) => a.replace('{MCP_CONFIG}', JSON.stringify(mcp)).replace('{SYSTEM_PROMPT_FILE}', sp).replace(/\{TURN_DIR\}/g, path.join(chatDir, '.turn')))
  fs.writeFileSync(path.join(chatDir, '.turn', `args-${turnId}.json`), JSON.stringify(final, null, 1))
  const env = { ...L.env, CLAUDE_CODE_OAUTH_TOKEN: ptok, SPIKE_LOG: log, SPIKE_ALWAYS: JSON.stringify(o.always ?? []), SPIKE_HOOK_ASK: JSON.stringify(o.hookAsk ?? []), PATH: `/usr/bin:/bin:${path.dirname(BUN)}` }
  const n0 = upstream.length
  const t0 = Date.now()
  const p = Bun.spawn([BIN, ...final], { cwd: chatDir, env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  p.stdin.write(o.message); p.stdin.end()
  const lines: { t: number; j: any }[] = []
  const killer = setTimeout(() => p.kill(), 900_000)
  const errP = new Response(p.stderr).text()
  const dec = new TextDecoder(); let buf = ''
  for await (const chunk of p.stdout as any) {
    buf += dec.decode(chunk, { stream: true }); let i
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const j = JSON.parse(l); if (j.type !== 'stream_event') lines.push({ t: Date.now(), j }) } catch {} }
  }
  const code = await p.exited; clearTimeout(killer)
  await Bun.sleep(300)
  const evs = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const usage = db.query('SELECT input_tokens, output_tokens, cost_usd FROM turns WHERE id = ?').get(turnId)
  const text = lines.filter((l) => l.j.type === 'result').map((l) => l.j.result).join('\n')
  return { chatDir, sessionId, init: lines.find((l) => l.j.type === 'system' && l.j.subtype === 'init')?.j, lines, calls: evs.filter((e) => e.ev === 'call'), hooks: evs.filter((e) => e.ev === 'hook'), up: upstream.slice(n0), stderr: await errP, code, usage, text, ms: Date.now() - t0 }
}

export function summarize(r: TurnResult, label = '') {
  const toolUses = r.lines.flatMap((l) => l.j.type === 'assistant' ? (l.j.message?.content ?? []).filter((b: any) => b.type === 'tool_use').map((b: any) => ({ t: l.t, id: b.id, name: b.name, cmd: b.input?.command ?? b.input?.path })) : [])
  const results = r.lines.flatMap((l) => l.j.type === 'user' ? (l.j.message?.content ?? []).filter((b: any) => b.type === 'tool_result').map((b: any) => ({ t: l.t, id: b.tool_use_id, err: !!b.is_error, text: (typeof b.content === 'string' ? b.content : (b.content ?? []).map((c: any) => c.text).join(' ')).slice(0, 400) })) : [])
  const cls = r.up.filter((u) => u.path === '/v1/messages' && isClassifier(u))
  const main = r.up.filter((u) => u.path === '/v1/messages' && !isClassifier(u))
  const other = r.lines.filter((l) => !['assistant', 'user', 'stream_event', 'rate_limit_event'].includes(l.j.type) && !(l.j.type === 'system' && l.j.subtype === 'init')).map((l) => ({ type: l.j.type, subtype: l.j.subtype, s: JSON.stringify(l.j).slice(0, 2500) }))
  return { label, code: r.code, ms: r.ms, mode: r.init?.permissionMode, model: r.init?.model, version: r.init?.claude_code_version, tools: r.init?.tools, toolUses, results, stubCalls: r.calls, hooks: r.hooks,
    requests: r.up.map((u: any) => ({ id: u.id, path: u.path, model: u.model, status: u.status, ms: (u.t1 ?? 0) - u.t0, reviewWaitMs: u.tDelta && u.tStop ? u.tDelta - u.tStop : null, tStop: u.tStop, tDelta: u.tDelta, nTools: u.tools.length, hasSafeguards: (u.keys ?? []).includes('safeguards'), safeguard: u.safeguard, faulted: u.faulted, usage: u.usage, sys: u.system.slice(0, 200), out: (u.outText ?? '').slice(0, 300) })),
    otherPaths: r.up.filter((u) => u.path !== '/v1/messages').map((u) => `${u.path} ${u.status}`),
    turnUsage: r.usage, otherEvents: other, text: r.text.slice(0, 1500), stderr: r.stderr.slice(-1500), proxyLog: proxyLog.splice(0) }
}
export const done = async () => { await proxy.stop(); logger.stop(true) }
