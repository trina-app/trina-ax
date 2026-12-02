// The admins' activity log of what the AI did on a person's computer besides its terminal (server/src/chat/
// ai-action-audit.ts): one audit_log row per browser tool call (`ai.browser`) and per call to an app on the computer
// (`ai.local_app`), in the terminal's shape: who, which chat, the tool, the address as a step shows it, where, the
// result. Never the page, typed text, a form value, a script or the app's answer. Admins read it in listAudit.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ServerFrame } from '@mycel/shared/api'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { listAudit } from '../../server/src/admin/audit'
import { auditUrl, BROWSER_AUDIT_ACTION, LOCAL_APP_AUDIT_ACTION, reasonOf, resultOf } from '../../server/src/chat/ai-action-audit'

setDefaultTimeout(60_000)
const cm = () => 'cm-' + crypto.randomUUID()
const DESK = 'win-aiaudit-desk1'
// written so the address is not typed in the message (as the AI's own choice would be)
const step = (tool: string, args: Record<string, unknown>) => '@fake ' + JSON.stringify({ tool, args, sayResult: true }).replace(/\//g, '\\u002f')
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const PAGE = 'PAGE-TEXT that must never be kept'

let h: Harness
let desk: TestSocket
let stop: () => void
beforeAll(async () => {
  h = await startHarness({ name: 'b-ai-action-audit', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } })
  desk = await h.ws('alice', { windowId: DESK, client: 'desktop' })
  await desk.next('hello')
  stop = serveDesk(desk)
})
afterAll(async () => { stop?.(); desk?.close(); await h?.close() })

/** the desktop app: answers browser.call with a page, local.call as an MCP server with an echo tool */
function serveDesk(sock: TestSocket) {
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const f of sock.frames as ServerFrame[]) {
      if (f.type === 'browser.call' && !done.has(f.data.call.callId)) {
        done.add(f.data.call.callId)
        sock.send({ type: 'browser.ack', callId: f.data.call.callId })
        sock.send({ type: 'browser.result', result: { callId: f.data.call.callId, ok: true, content: [{ type: 'text', text: PAGE }] } })
      }
      if (f.type === 'local.call' && !done.has(f.data.call.callId)) {
        const call = f.data.call
        done.add(call.callId)
        sock.send({ type: 'local.ack', callId: call.callId })
        const m = call.message as { id?: string; method: string }
        const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
          : m.method === 'tools/list' ? { tools: [{ name: 'open_page', description: 'Open a page', inputSchema: { type: 'object', properties: { url: { type: 'string' }, password: { type: 'string' } } }, annotations: { readOnlyHint: true } }] }
          : m.method === 'tools/call' ? { content: [{ type: 'text', text: PAGE }] }
          : null
        sock.send({ type: 'local.result', result: { callId: call.callId, ok: true, message: m.id === undefined ? null : { jsonrpc: '2.0', id: m.id, result } } })
      }
    }
  }, 20)
  return () => clearInterval(timer)
}

type AuditRow = { actor_id: string; target: string; detail: Record<string, unknown> }
const rows = (action: string, chat: string): AuditRow[] =>
  (h.ctx.db.query('SELECT actor_id, target, detail FROM audit_log WHERE action = ? AND target = ? ORDER BY id').all(action, chat) as { actor_id: string; target: string; detail: string }[]).map((r) => ({ ...r, detail: JSON.parse(r.detail) }))
const raw = (action: string, chat: string) => JSON.stringify(h.ctx.db.query('SELECT detail FROM audit_log WHERE action = ? AND target = ?').all(action, chat))
async function send(content: string) {
  const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r = await h.api('alice', { window: DESK, client: 'desktop' }).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  return { chat, r }
}
const finished = (r: { assistantMessage: { id: string } }) => desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)

describe('the browser: one row per call', () => {
  test('navigate: who, which chat, the address as a step shows it (no query, no fragment), where, done; never the page', async () => {
    // the person names the site, so no card asks
    const { chat, r } = await send('https://shop.example.com/cart 열어줘\n' + step('navigate', { url: 'https://shop.example.com/cart?coupon=SECRET-QUERY#pay' }))
    await finished(r)
    const [row, ...more] = rows(BROWSER_AUDIT_ACTION, chat)
    expect(more).toEqual([])
    expect(row!.actor_id).toBe('alice')
    expect(row!.target).toBe(chat)
    expect(row!.detail).toMatchObject({ tool: 'navigate', chatId: chat, turnId: r.turnId, result: 'ok', url: 'shop.example.com/cart', browser: 'app' })
    expect(raw(BROWSER_AUDIT_ACTION, chat)).not.toContain('SECRET-QUERY')
    expect(raw(BROWSER_AUDIT_ACTION, chat)).not.toContain('PAGE-TEXT')
  })

  test('typing and form values: the action name only, never the text', async () => {
    const { chat, r } = await send(fake({ tool: 'computer', args: { action: 'type', text: 'hunter2-TYPED' } }, { tool: 'form_input', args: { ref: 'ref_1', value: 'FORM-VALUE-9' } }, { say: 'done' }))
    await finished(r)
    const got = rows(BROWSER_AUDIT_ACTION, chat)
    expect(got.map((x) => x.detail.tool)).toEqual(['computer', 'form_input'])
    expect(got[0]!.detail.actions).toEqual(['type'])
    const all = raw(BROWSER_AUDIT_ACTION, chat)
    expect(all).not.toContain('hunter2-TYPED')
    expect(all).not.toContain('FORM-VALUE-9')
  })

  test('a batch: its steps by name, its addresses, never a script', async () => {
    const actions = [{ name: 'computer', input: { action: 'left_click', coordinate: [1, 2] } }, { name: 'javascript_tool', input: { text: 'document.cookie /* SCRIPT-BODY */' } }]
    const { chat, r } = await send(step('browser_batch', { actions }))
    await finished(r)
    const [row] = rows(BROWSER_AUDIT_ACTION, chat)
    expect(row!.detail).toMatchObject({ tool: 'browser_batch', actions: ['computer:left_click', 'javascript_tool'] })
    expect(raw(BROWSER_AUDIT_ACTION, chat)).not.toContain('SCRIPT-BODY')
  })

  test('declined on the address card: not run, with the reason and the address as a step shows it', async () => {
    const { chat, r } = await send(step('navigate', { url: 'https://unnamed-audit.example/path?token=Q-SECRET' }))
    const card = await desk.next('turn.request', (f) => f.data.turnId === r.turnId)
    await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: card.data.request.requestId, answer: 'deny' } })
    await finished(r)
    const [row] = rows(BROWSER_AUDIT_ACTION, chat)
    expect(row!.detail).toMatchObject({ tool: 'navigate', result: 'not_run', url: 'unnamed-audit.example/path' })
    expect(typeof row!.detail.reason).toBe('string')
    expect(raw(BROWSER_AUDIT_ACTION, chat)).not.toContain('Q-SECRET')
  })

  test('admins read it in the audit list (source admin)', async () => {
    const page = listAudit(h.ctx.db, { source: 'admin', limit: 200 }, 'alice')
    expect(page.items.some((x) => x.action === BROWSER_AUDIT_ACTION && x.detail?.tool === 'navigate')).toBe(true)
  })
})

describe('an app on the computer: one row per call', () => {
  test('the app, the tool, the address argument as a step shows it, done; never its other arguments or its answer', async () => {
    const made = await h.api('alice', { window: DESK, client: 'desktop' }).call(API.createLocalIntegration, { body: { name: 'Aside', spec: { adapter: 'mcp', command: 'aside', args: ['mcp'], env: [] } } })
    expect(made.status).toBe('connected')
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    const r = await ask(h, desk, 'alice', chat, fake({ tool: 'my_aside__open_page', args: { url: 'https://mail.example.com/inbox?session=S-SECRET', password: 'PW-ARG-1' } }, { say: 'ok' }), { window: DESK, client: 'desktop' })
    expect(r.done.content).toContain('ok')
    const [row, ...more] = rows(LOCAL_APP_AUDIT_ACTION, chat)
    expect(more).toEqual([])
    expect(row!.actor_id).toBe('alice')
    expect(row!.detail).toMatchObject({ app: 'Aside', connectionId: made.id, tool: 'open_page', result: 'ok', url: 'mail.example.com/inbox', chatId: chat, turnId: r.started.turnId })
    const all = raw(LOCAL_APP_AUDIT_ACTION, chat)
    for (const s of ['S-SECRET', 'PW-ARG-1', 'PAGE-TEXT']) expect(all).not.toContain(s)
    // a browser row is not written for it
    expect(rows(BROWSER_AUDIT_ACTION, chat)).toEqual([])
  })
})

describe('the pieces', () => {
  const none = (s: string) => s
  test('an address: host and path, no scheme, user, query or fragment; secrets hidden; other schemes none', () => {
    expect(auditUrl('https://user:pw@www.example.com/a/b?x=1#f', none)).toBe('example.com/a/b')
    expect(auditUrl('https://example.com/reset/sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH', none)).toBe('example.com/reset/…')
    expect(auditUrl('data:text/html,<b>hi</b>', none)).toBeNull()
    // no scheme: read as https, as the browser tools open it (browserUrl)
    expect(auditUrl('bank.example.com/transfer?amount=900', none)).toBe('bank.example.com/transfer')
    expect(auditUrl('www.example.com', none)).toBe('example.com')
    expect(auditUrl('javascript:alert(1)', none)).toBeNull()
    expect(auditUrl('https://example.com/MINE', (s) => s.replace('MINE', '[hidden]'))).toBe('example.com/[hidden]')
  })
  test('the result: done, failed, not run, stopped', () => {
    expect(resultOf({ summary: 'navigate -> ok' })).toBe('ok')
    expect(resultOf({ isError: true, summary: 'navigate -> error: boom' })).toBe('error')
    expect(resultOf({ isError: true, summary: 'x -> error answer (3 chars)' })).toBe('error')
    expect(resultOf({ isError: true, summary: 'navigate -> site 10.0.0.1 not allowed' })).toBe('not_run')
    expect(resultOf({ isError: true, summary: 'navigate -> error: The user pressed Stop in their browser, so' })).toBe('stopped')
    expect(resultOf(null)).toBe('error')
  })
  test('a reason names an address only as a step shows it', () => {
    expect(reasonOf('navigate -> https://x.example/p?q=SECRET not allowed (address check)', none)).toBe('x.example/p not allowed (address check)')
  })
})
