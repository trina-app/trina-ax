// The key guard of the desktop app's browser, end to end (docs/decisions/20261124-browser-key-guard.md): a fake desktop
// window shows a fake API key page with canary keys of many shapes; the AI reads it every way it can. Like Claude in
// Chrome the model reads the page as shown, the canaries included (docs/decisions/20261207-loosen-web-gates.md: only
// the person's stored connection keys are hidden from it); no canary (nor the middle of one) reaches tool_events, the
// audit log or the server log. Like Claude (docs/decisions/20261130-browser-like-claude.md) nothing is refused or
// handed over: screenshots and scripts run, and a screenshot shared into the chat is not saved while the page shows a
// key. Ordinary pages come through unchanged. A
// password the person gave in the chat and the AI typed is hidden in the answer and every record.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { createLogger } from '../../server/src/log'
import { CANARIES, keyPageOutline, middleOf } from '../lib/page-key-canaries'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const DESK = 'win-desk-keys1'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex').toString('base64')
const VALUES = Object.values(CANARIES).map((c) => c.value)

const NORMAL_PAGE = [
  'https://shop.example.test/orders — Orders',
  '- heading "주문 내역" level=1 [ref_1]',
  '- paragraph "Order 123e4567-e89b-12d3-a456-426614174000 shipped on 2026-11-24. Input tokens: 12,345." [ref_2]',
  '- link "commit 3f2a9c1" [ref_3] href="/org/repo/commit/3f2a9c1e5b4d7a8c9e0f1a2b3c4d5e6f7a8b9c0d"',
  '- button "Create new secret key" [ref_4]',
].join('\n')

let h: Harness
let desk: TestSocket
const lines: string[] = []
/** what the fake window's page is now */
let page: 'key' | 'normal' = 'normal'
beforeAll(async () => {
  h = await startHarness({ name: 'b-browser-key-guard', askUserTimeoutMs: 5000, log: createLogger({ level: 'debug', sink: (l) => lines.push(l) }) })
  desk = await h.ws('alice', { windowId: DESK, client: 'desktop' })
  await desk.next('hello')
})
afterAll(async () => { desk?.close(); await h.close() })

/** the plain text of the key page (get_page_text), a JSON body (read_network_requests), console lines */
const keyText = () => Object.entries(CANARIES).map(([name, c]) => `${name}\n${c.label ?? 'API key'}\n${c.value}`).join('\n\n')
const keyJson = () => JSON.stringify({ data: Object.values(CANARIES).map((c, i) => ({ id: `key_${i}`, secret: c.value })) })

/** the desktop app: answers each browser.call that comes from now on from the page it shows; a batch that clicks
 * "Create key" opens the key page */
function serve(sock: TestSocket) {
  const from = sock.frames.length
  const done = new Set<string>()
  const seen: { tool: string; args: Record<string, unknown> }[] = []
  const timer = setInterval(() => {
    for (const f of sock.frames.slice(from)) {
      if (f.type !== 'browser.call' || done.has(f.data.call.callId)) continue
      const c = f.data.call
      done.add(c.callId)
      seen.push({ tool: c.tool, args: c.args })
      sock.send({ type: 'browser.ack', callId: c.callId })
      // a screenshot the AI asked to show in the chat comes marked so (the desktop app's save_to_disk)
      const text = (t: string, image = false) => ({ callId: c.callId, ok: true, content: [{ type: 'text', text: t }, ...(image ? [{ type: 'image', mime: 'image/png', data: PNG, ...(c.args.save_to_disk ? { shareToChat: true } : {}) }] : [])] })
      let r
      if (c.tool === 'read_page') r = text(page === 'key' ? keyPageOutline() : NORMAL_PAGE)
      else if (c.tool === 'get_page_text') r = text(page === 'key' ? `https://console.example.test/settings/keys — API keys\n\n${keyText()}` : 'Orders\nOrder 123e4567-e89b-12d3-a456-426614174000 shipped.')
      else if (c.tool === 'find') r = text(page === 'key' ? keyPageOutline().split('\n').filter((l) => l.includes('textbox')).map((l) => `${l.trim()} at (640, 300)`).join('\n') : '- button "Create new secret key" [ref_4] at (640, 300)')
      else if (c.tool === 'read_network_requests') r = text(page === 'key' ? keyJson() : '[]')
      else if (c.tool === 'read_console_messages') r = text(page === 'key' ? Object.values(CANARIES).map((x) => `[log] created key ${x.value}`).join('\n') : 'No console messages.')
      else if (c.tool === 'javascript_tool') r = text(page === 'key' ? JSON.stringify(VALUES) : '"ok"')
      else if (c.tool === 'computer') r = text('Screenshot · viewport 1280x800', c.args.action === 'screenshot' || c.args.action === 'zoom')
      else if (c.tool === 'browser_batch') { page = 'key'; r = text('[1/2] computer:\nleft click on "Create new secret key"\n[2/2] computer:\nScreenshot · viewport 1280x800', true) }
      else r = text(`${c.tool} done`)
      sock.send({ type: 'browser.result', result: r })
    }
  }, 20)
  return { seen, stop: () => clearInterval(timer) }
}

const ask = async (...ds: unknown[]) => {
  const chat = await h.api('alice').call(API.createChat, { body: {} })
  const r = await h.api('alice', { window: DESK, client: 'desktop' }).call(API.sendMessage, { params: { id: chat.id }, body: { content: fake(...ds), clientMessageId: cm(), attachmentIds: [] } })
  const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
  return { turnId: r.turnId, chatId: chat.id, content: d.data.message.content as string }
}

/** every value of every row of every table (but `skip`), as text */
function databaseText(skip: ReadonlySet<string> = new Set()): string {
  const out: string[] = []
  const tables = h.ctx.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
  for (const { name } of tables) {
    if (skip.has(name)) continue
    for (const row of h.ctx.db.query(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]) {
      for (const v of Object.values(row)) out.push(v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : String(v))
    }
  }
  return out.join('\n')
}

/** the files under a folder that hold one of the values (as text or in base64), and the folders that could not be
 * read (a folder the server keeps closed) */
function filesHolding(root: string, values: readonly string[]): { hits: string[]; closed: string[] } {
  const hits: string[] = []
  const closed: string[] = []
  const forms = values.flatMap((v) => [v, middleOf(v), Buffer.from(v).toString('base64').slice(4, 24)])
  const walk = (dir: string) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { closed.push(path.relative(root, dir)); return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { walk(p); continue }
      if (!e.isFile()) continue
      let text: string
      try { if (fs.statSync(p).size > 50_000_000) continue; text = fs.readFileSync(p).toString('latin1') } catch { closed.push(path.relative(root, p)); continue }
      if (forms.some((x) => text.includes(x))) hits.push(path.relative(root, p))
    }
  }
  walk(root)
  return { hits, closed }
}

const leaks = (text: string) => VALUES.filter((v) => text.includes(v) || text.includes(middleOf(v)))

describe('browser key guard (canary)', () => {
  test('a key page read every way: the model reads it as shown; no canary reaches the records or the log; nothing is refused', async () => {
    page = 'key'
    const w = serve(desk)
    try {
      const steps = [
        { tool: 'read_page', args: {}, sayResult: true },
        { tool: 'get_page_text', args: {}, sayResult: true },
        { tool: 'find', args: { query: 'API key' }, sayResult: true },
        { tool: 'read_network_requests', args: {}, sayResult: true },
        { tool: 'read_console_messages', args: {}, sayResult: true },
        { tool: 'computer', args: { action: 'screenshot', save_to_disk: true }, inspectImages: true, sayResult: true },
        { tool: 'computer', args: { action: 'zoom', region: [0, 0, 400, 200] }, inspectImages: true, sayResult: true },
        { tool: 'javascript_tool', args: { action: 'javascript_exec', text: 'document.querySelector("input").value' }, sayResult: true },
        { tool: 'browser_batch', args: { actions: [{ name: 'read_page', input: {} }, { name: 'computer', input: { action: 'screenshot' } }] }, inspectImages: true, sayResult: true },
      ]
      const said = await ask(...steps.flatMap((s) => [s, { say: '\n=====\n' }]))
      const parts = said.content.split('\n=====\n')
      // what the model got, step by step (the fake engine says each tool result back exactly as it got it): the page as
      // shown, like Claude in Chrome ("copy the new API key from this page into .env" works)
      expect(leaks(parts[0]!).length).toBeGreaterThan(0)
      expect(parts[0]).not.toContain('[hidden key]')
      expect(parts[0]).toContain('Keep working on the task')
      expect(said.content).not.toMatch(/Not run|take it from here|Stop using this page|refused/)
      for (const i of [1, 2, 3, 4]) { expect(parts[i]).not.toContain('[hidden key]'); expect(leaks(parts[i]!).length).toBeGreaterThan(0) }
      // the screenshot, the zoom and the batch: taken, the picture reaches the model (like Claude)
      for (const i of [5, 6, 8]) expect(JSON.parse(parts[i]!).images).toEqual([{ mimeType: 'image/png', magic: '89504e470d0a1a0a' }])
      expect(JSON.parse(parts[5]!).text).toContain('The screenshot was not shown in the chat')
      // the script ran; what it returned reaches the model as it is
      expect(leaks(parts[7]!).length).toBeGreaterThan(0)
      expect(w.seen.map((s) => s.tool).filter((t) => t === 'computer' || t === 'javascript_tool' || t === 'browser_batch')).toEqual(['computer', 'computer', 'javascript_tool', 'browser_batch'])
      // the shared screenshot is not saved into the chat (the page shows a key)
      expect(fs.existsSync(path.join(h.team, 'users/alice/.attachments', said.chatId))).toBe(false)

      // the records: tool_events (the audit line), audit_log, the steps kept with the answer, the server log
      const events = h.ctx.db.query('SELECT tool, summary FROM tool_events WHERE turn_id = ? ORDER BY id').all(said.turnId) as { tool: string; summary: string }[]
      expect(leaks(JSON.stringify(events))).toEqual([])
      expect(events.find((e) => e.tool === 'read_page')!.summary).toBe('read_page -> ok')
      expect(events.find((e) => e.tool === 'computer')!.summary).toBe('computer -> ok (a shared screenshot not saved: key on the page)')
      expect(leaks(JSON.stringify(h.ctx.db.query('SELECT * FROM audit_log').all()))).toEqual([])
      const kept = h.ctx.db.query("SELECT steps, step_notes FROM messages WHERE chat_id = ? AND role = 'assistant'").all(said.chatId)
      expect(leaks(JSON.stringify(kept))).toEqual([])
      expect(leaks(lines.join('\n'))).toEqual([])
      // every other table: only the answer holds them (the fake engine says each result back in it; messages and its
      // search index), as a chat with Claude would
      expect(leaks(databaseText(new Set(['messages', 'messages_fts', 'messages_fts_content'])))).toEqual([])
      // on disk: only the database and the engine's own session file (Claude Code's transcript, as in Claude Code)
      for (const root of [h.dataDir, h.team]) {
        const scan = filesHolding(root, VALUES)
        expect(scan.hits.filter((f) => !/^app\.db(-wal)?$/.test(f) && !/^sessions\/[^/]+\/[^/]+\.jsonl$/.test(f))).toEqual([])
        // the person's own folders are read (a closed folder is one the server keeps from everyone)
        expect(scan.closed.filter((p) => p === '' || p.startsWith('users/alice'))).toEqual([])
      }
    } finally { w.stop(); page = 'normal' }
  })

  test('a batch that opens the key screen and photographs it: the picture comes through, nothing read again', async () => {
    page = 'normal'
    const w = serve(desk)
    try {
      const said = await ask({ tool: 'browser_batch', args: { actions: [{ name: 'computer', input: { action: 'left_click', ref: 'ref_4' } }, { name: 'computer', input: { action: 'screenshot' } }] }, inspectImages: true, sayResult: true })
      const got = JSON.parse(said.content)
      expect(got.images).toHaveLength(1)
      expect(w.seen.map((s) => s.tool)).toEqual(['browser_batch'])
      expect(leaks(said.content + JSON.stringify(h.ctx.db.query("SELECT summary FROM tool_events WHERE tool = 'browser_batch'").all()))).toEqual([])
    } finally { w.stop(); page = 'normal' }
  })

  test('a password the person gave in the chat: typed into the page, hidden in the answer, the steps and every record', async () => {
    page = 'normal'
    const w = serve(desk)
    const PW = 'Blue-Hunter-7731'
    const CODE = '482913'
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const content = [
        `Sign in to the shop with my password ${PW} and the 2FA code ${CODE}, then search for blue shoes.`,
        fake(
          // text written before the typing call: it streams out only after the call's secret joined the redactor
          { say: `Typing ${CODE} and ${PW} now. ` },
          { tool: 'computer', args: { action: 'left_click', ref: 'ref_2' } },
          { tool: 'computer', args: { action: 'type', text: PW } },
          { tool: 'computer', args: { action: 'key', text: 'Enter' } },
          { tool: 'form_input', args: { ref: 'ref_3', value: CODE } },
          { tool: 'browser_batch', args: { actions: [{ name: 'computer', input: { action: 'type', text: 'blue shoes' } }, { name: 'computer', input: { action: 'key', text: 'Enter' } }] } },
          { say: `Signed in with ${PW} and code ${CODE}; searched for blue shoes.` },
        ),
      ].join('\n')
      const from = desk.frames.length
      const r = await h.api('alice', { window: DESK, client: 'desktop' }).call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
      const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
      // nothing streamed live held them (the person's own message and the call to their browser window carry them, by
      // design), and the chat's placeholder title (from the message) does not either
      const streamed = JSON.stringify(desk.frames.slice(from).filter((f) => f.type !== 'browser.call' && !(f.type === 'message.created' && f.data?.message?.role === 'user')))
      const title = (h.ctx.db.query('SELECT title FROM chats WHERE id = ?').get(chat.id) as { title: string | null }).title ?? ''
      expect(title).not.toContain(PW)
      // the page got exactly what the person gave (nothing refused)
      expect(w.seen.map((s) => [s.tool, s.args.text ?? s.args.value ?? ''])).toEqual([['computer', ''], ['computer', PW], ['computer', 'Enter'], ['form_input', CODE], ['browser_batch', '']])
      // the answer: hidden; a search term the person typed is not a secret and stays
      const answer = d.data.message.content as string
      expect(answer).not.toContain(PW)
      expect(answer).not.toContain(CODE)
      expect(answer).toContain('blue shoes')
      // the steps, tool_events, the audit log, the server log: never the value
      const saved = h.ctx.db.query('SELECT content, steps FROM messages WHERE id = ?').get(r.assistantMessage.id) as { content: string; steps: string | null }
      const events = JSON.stringify(h.ctx.db.query('SELECT * FROM tool_events WHERE turn_id = ?').all(r.turnId))
      for (const v of [PW, CODE]) {
        expect({ v, streamed: streamed.includes(v) }).toEqual({ v, streamed: false })
        expect(saved.content).not.toContain(v)
        expect(saved.steps ?? '').not.toContain(v)
        expect(events).not.toContain(v)
        expect(JSON.stringify(h.ctx.db.query('SELECT * FROM audit_log').all())).not.toContain(v)
        expect(lines.join('\n')).not.toContain(v)
      }
    } finally { w.stop() }
  })

  test('an ordinary page comes through unchanged, and its screenshot is taken without a read first', async () => {
    page = 'normal'
    const w = serve(desk)
    try {
      const said = await ask({ tool: 'read_page', args: {}, sayResult: true }, { say: '\n=====\n' }, { tool: 'computer', args: { action: 'screenshot' }, inspectImages: true, sayResult: true })
      const [read, shot] = said.content.split('\n=====\n')
      expect(read).toBe(NORMAL_PAGE)
      expect(JSON.parse(shot!).images).toEqual([{ mimeType: 'image/png', magic: '89504e470d0a1a0a' }])
      expect(w.seen.map((s) => s.tool)).toEqual(['read_page', 'computer'])
      const events = h.ctx.db.query("SELECT summary FROM tool_events WHERE turn_id = ? AND tool IN ('read_page', 'computer') ORDER BY id").all(said.turnId) as { summary: string }[]
      expect(events.map((e) => e.summary)).toEqual(['read_page -> ok', 'computer -> ok'])
    } finally { w.stop() }
  })

  test('the desktop rules: work like Claude, sign in with what the person gives, no refusal of our own', async () => {
    const said = await ask({ echo: 'system' })
    expect(said.content).toContain('Work on the web like Claude does: do what the user asks, signing in included.')
    expect(said.content).toContain('You read a page as it is shown, a key or token on it included')
    expect(said.content).not.toContain('A key, token or secret that a page shows reaches you as [hidden key]')
    expect(said.content).not.toContain('Never type passwords')
    expect(said.content).not.toContain('stop at the screen that shows the key')
  })
})
