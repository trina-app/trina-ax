// Component B: the in-app browser relay. Browser tools exist only for a message sent from a connected desktop
// window; calls go to that window only (WebSocket or long-poll), results come back once; office-network addresses
// need the person's OK; shared screenshots land in the chat attachment folder; a window that stays away fails the call.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { hostOf, isPrivateHost, privateIp } from '../../server/src/realtime/private-net'
import { urlsOf } from '../../server/src/realtime/browser-tools'
import { VISION_FITTED_IMAGES, VISION_TURN_IMAGES } from '../../server/src/files/vision'
import { hwpPluginOn } from '../lib/hwp-plugin'
import { setWebAllowAll } from '../../server/src/tools/web-allow-all'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { buildTurnContext, buildTurnPrompt, NO_BROWSER_RULE, type PromptInput } from '../../server/src/chat/prompt'
import { loadPrincipal } from '../../server/src/policy/access'
import { mp4Available } from '../../server/src/promo-video/render'

setDefaultTimeout(30_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const DESK = 'win-desk-0001'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex').toString('base64')

let h: Harness
let desk: TestSocket
let web: TestSocket
beforeAll(async () => {
  h = await startHarness({ name: 'b-browser', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } })
  // edit_hwp is in the lists below: it comes with the HWP plugin (tools/hwp-writing.ts)
  hwpPluginOn(h.ctx)
  desk = await h.ws('alice', { windowId: DESK, client: 'desktop' })
  await desk.next('hello')
  web = await h.ws('alice', { windowId: 'win-web-00001' })
  await web.next('hello')
})
afterAll(async () => { desk?.close(); web?.close(); await h.close() })

/** the desktop app: answer browser.call frames with a scripted result */
function serve(sock: TestSocket, answer: (call: { callId: string; tool: string; args: Record<string, unknown> }) => unknown) {
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const f of sock.frames) {
      if (f.type !== 'browser.call' || done.has(f.data.call.callId)) continue
      done.add(f.data.call.callId)
      sock.send({ type: 'browser.ack', callId: f.data.call.callId })
      const r = answer(f.data.call)
      if (r) sock.send({ type: 'browser.result', result: r })
    }
  }, 20)
  return () => clearInterval(timer)
}

const send = (content: string, o: { window?: string; client?: 'desktop' | 'web' } = { window: DESK, client: 'desktop' }) => async (chatId: string) =>
  h.api('alice', o).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })

describe('browser tools', () => {
  test('desktop window: browser tools offered, the call reaches only that window, the result comes back once', async () => {
    const stop = serve(desk, (c) => ({ callId: c.callId, ok: true, content: [{ type: 'text', text: `opened ${c.args.url}` }] }))
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const r = await send(fake({ echo: 'tools' }, { say: ' | ' }, { tool: 'navigate', args: { url: 'https://example.com' }, sayResult: true }, { say: ' | ' }, { echo: 'system' }))(chat.id)
      const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const [tools, result, system] = d.data.message.content.split(' | ').map((x) => x.trim())
      for (const t of ['navigate', 'computer', 'read_page', 'browser_batch', 'preview_start', 'tabs_context']) expect(tools!.split(',')).toContain(t)
      expect(result).toBe('opened https://example.com')
      expect(system).toContain('## Browser (desktop app)')
      expect(system).not.toContain('There is no browser in this app')
      expect(d.data.message.steps.find((s) => s.tool === 'navigate')).toMatchObject({ kind: 'browser', label: 'Open page · https://example.com', status: 'ok' })
      expect(web.frames.some((f) => f.type === 'browser.call')).toBe(false)
    } finally { stop() }
  })

  test('a web window gets no browser tools; a desktop message without a connected window neither', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(fake({ echo: 'tools' }), { window: 'win-web-00001', client: 'web' })(chat.id)
    const d = await web.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
    // file tools, B's tools (set_title: the chat's first message; edit_files) and C's registered tools (make_file, edit_hwp, share_file,
    // artifact, web_fetch, save_url, schedule_*, promo_video, intro_deck, move_skill, post_to_room), skill and find_skills; no browser tools
    // save_promo_video only where this server can render the MP4 (promo-video/render.ts mp4Available: a Mac dev server),
    // so a Linux CI runner does not get it
    const got = d.data.message.content.split(',')
    expect(got.includes('save_promo_video')).toBe(mp4Available(h.ctx))
    expect(got.filter((x: string) => x !== 'save_promo_video').join(',')).toBe('artifact,artifact_doc,ask_user,change_folder_access,change_group_members,change_project_members,comment_docx,connect_service,copy_files,create_group,create_project,delete_files,edit,edit_files,edit_hwp,edit_office,edit_pdf,find_skills,forget,glob,grep,intro_deck,list,looking_at,make_file,make_zip,merge_pdfs,move_files,move_skill,my_folders,post_to_room,promo_video,promo_video_versions,query_data,read,remember,rename_file,rename_files,resize_images,room_file,room_read,rooms,save_connector_file,save_room_file,save_url,schedule_create,schedule_delete,schedule_list,search_chats,set_title,share_file,share_folder,share_with_person,shared_with_me,skill,skill_files,split_pdf,stamp_pdf,stop_sharing,todo_write,trina_docs,unzip_file,web_fetch,who_can_open,write')
    const r2 = await send(fake({ echo: 'tools' }), { window: 'win-desk-gone1', client: 'desktop' })(chat.id)
    const d2 = await web.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
    expect(d2.data.message.content).not.toContain('navigate')
  })

  test('on the web the AI is told the desktop app has the browser, so it says so instead of only "I cannot" (QA TC-242)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(fake({ echo: 'system' }), { window: 'win-web-00002', client: 'web' })(chat.id)
    const d = await web.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
    expect(d.data.message.content).toContain('There is no browser in this app (the web or a phone).')
    expect(d.data.message.content).toContain('desktop app has a browser next to the chat')
    expect(d.data.message.content).not.toContain('## Browser (desktop app)')
  })

  test('the "no browser here" line only with the web-or-phone flag (turn.ts sets it for the person\'s own chat or a shared chat there): never in a confidential chat or a room, even with the flag', () => {
    const user = loadPrincipal(h.ctx.db, 'alice')!
    const base: PromptInput = { user, groupNames: [], locale: 'en', timeZone: 'UTC', memories: [], project: null, browser: false, tools: [], history: null, now: new Date('2026-11-12T09:00:00Z') }
    const cases: [string, PromptInput, boolean][] = [
      ['own chat on the web', { ...base, browserInDesktopApp: true }, true],
      ['no flag', base, false],
      ['confidential', { ...base, browserInDesktopApp: true, confidential: 'chat' }, false],
      // a shared chat: the asker's own browser works there too (docs/decisions/20261126-shared-chat-own-tools.md)
      ['shared', { ...base, browserInDesktopApp: true, shared: { project: 'Falcon', audience: 3, asker: user.name } }, true],
    ]
    for (const [name, input, has] of cases) {
      for (const text of [buildTurnPrompt(h.ctx.files, input), buildTurnContext(h.ctx.files, input)]) {
        expect({ name, has: text.includes(NO_BROWSER_RULE), desktop: text.includes('## Browser (desktop app)') }).toEqual({ name, has, desktop: false })
      }
    }
  })

  test('"Allow all websites" (url-gate ①d): a browser tool opens an address the AI wrote without the address card, named in its audit line', async () => {
    const stop = serve(desk, (c) => ({ callId: c.callId, ok: true, content: [{ type: 'text', text: `opened ${c.args.url}` }] }))
    expect(setWebAllowAll(h.ctx.db, 'alice', true, { via: 'settings' })).toBe(true)
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      // written so the address is not typed in the message (as an injection would)
      const step = '@fake ' + JSON.stringify({ tool: 'navigate', args: { url: 'https://www.example.com/allow-all-check' }, sayResult: true }).replace(/\//g, '\\u002f')
      const r = await send(step)(chat.id)
      const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(d.data.message.content).toContain('opened https://www.example.com/allow-all-check')
      expect(desk.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r.turnId)).toBe(false)
      const ev = h.ctx.db.query("SELECT summary FROM tool_events WHERE turn_id = ? AND tool = 'navigate'").get(r.turnId) as { summary: string }
      expect(ev.summary).toContain('(all websites allowed)')
    } finally {
      setWebAllowAll(h.ctx.db, 'alice', false, { via: 'settings' })
      stop()
    }
  })

  test('office-network address: the sending window is asked; "always" is remembered, "deny" stops the call', async () => {
    const stop = serve(desk, (c) => ({ callId: c.callId, ok: true, content: [{ type: 'text', text: 'intranet page' }] }))
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const r = await send(fake({ tool: 'navigate', args: { url: 'http://192.168.10.5/wiki' }, sayResult: true }))(chat.id)
      const card = await desk.next('turn.request', (f) => f.data.turnId === r.turnId)
      expect(card.data.request).toMatchObject({ kind: 'browser_site', host: '192.168.10.5' })
      expect(web.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r.turnId)).toBe(false)
      // listed for the desktop window only
      expect((await h.api('alice', { window: DESK, client: 'desktop' }).call(API.listTurnRequests, { params: { id: chat.id } })).items.length).toBe(1)
      expect((await h.api('alice', { window: 'win-web-00001' }).call(API.listTurnRequests, { params: { id: chat.id } })).items.length).toBe(0)
      // the wrong kind of answer does not count
      const wrong = await h.req('alice', `/api/turns/${r.turnId}/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ask_user', requestId: card.data.request.requestId, answer: 'x' }) })
      expect(wrong.status).toBe(409)
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: card.data.request.requestId, decision: 'always' } })
      const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(d.data.message.content).toBe('intranet page')
      expect(h.ctx.db.query("SELECT host FROM browser_site_grants WHERE user_id = 'alice'").all()).toEqual([{ host: '192.168.10.5' }])
      // granted: no card the second time
      const r2 = await send(fake({ tool: 'navigate', args: { url: 'http://192.168.10.5/other' }, sayResult: true }))(chat.id)
      const d2 = await desk.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
      expect(d2.data.message.content).toBe('intranet page')
      expect(desk.frames.filter((f) => f.type === 'turn.request' && f.data.turnId === r2.turnId).length).toBe(0)
      // another private host, denied
      const r3 = await send(fake({ tool: 'browser_batch', args: { actions: [{ name: 'navigate', input: { url: 'intranet.corp' } }] }, sayResult: true }))(chat.id)
      const card3 = await desk.next('turn.request', (f) => f.data.turnId === r3.turnId)
      expect(card3.data.request).toMatchObject({ kind: 'browser_site', host: 'intranet.corp' })
      await h.api('alice').call(API.answerTurn, { params: { id: r3.turnId }, body: { kind: 'browser_site', requestId: card3.data.request.requestId, decision: 'deny' } })
      const d3 = await desk.next('message.done', (f) => f.data.messageId === r3.assistantMessage.id, 20_000)
      expect(d3.data.message.content).toContain('did not allow opening intranet.corp')
    } finally { stop() }
  })

  test('office-network address with the team "Always allow" switch off: a site kept for good does not count and the card offers no Always (ask registry finding)', async () => {
    const stop = serve(desk, (c) => ({ callId: c.callId, ok: true, content: [{ type: 'text', text: 'intranet page' }] }))
    h.ctx.db.query("INSERT OR IGNORE INTO browser_site_grants (user_id, host) VALUES ('alice', '192.168.10.7')").run()
    updateTeamSettings(h.ctx.db, { roomAlwaysAllow: false } as never)
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const r = await send(fake({ tool: 'navigate', args: { url: 'http://192.168.10.7/wiki' }, sayResult: true }))(chat.id)
      const card = await desk.next('turn.request', (f) => f.data.turnId === r.turnId)
      expect(card.data.request).toMatchObject({ kind: 'browser_site', host: '192.168.10.7', noAlways: true })
      await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: card.data.request.requestId, decision: 'always' } })
      const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(d.data.message.content).toBe('intranet page')
    } finally {
      updateTeamSettings(h.ctx.db, { roomAlwaysAllow: true } as never)
      h.ctx.db.query("DELETE FROM browser_site_grants WHERE user_id = 'alice' AND host = '192.168.10.7'").run()
      stop()
    }
  })

  test('a browser site card waits after the answer (docs/decisions/20261119-safety-cards-wait.md): for that window only, and the answer opens it once in that window', async () => {
    const stop = serve(desk, (c) => ({ callId: c.callId, ok: true, content: [{ type: 'text', text: 'wiki page' }] }))
    // the window's browser was asked to open the address (each call once)
    const calls = () => desk.frames.filter((f) => f.type === 'browser.call' && JSON.stringify(f.data.call.args).includes('192.168.10.9')).length
    h.rt().safetyCardsWait = true
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const r = await send(fake({ tool: 'navigate', args: { url: 'http://192.168.10.9/wiki' }, sayResult: true }))(chat.id)
      const card = await desk.next('turn.request', (f) => f.data.turnId === r.turnId)
      expect(card.data.request).toMatchObject({ kind: 'browser_site', host: '192.168.10.9' })
      const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(JSON.parse(d.data.message.content)).toMatchObject({ waiting_for_user: true })
      expect(calls()).toBe(0)
      // after the answer ended: listed for the desktop window only, from the database
      expect((await h.api('alice', { window: DESK, client: 'desktop' }).call(API.listTurnRequests, { params: { id: chat.id } })).items.map((x) => x.request.requestId)).toEqual([card.data.request.requestId])
      expect((await h.api('alice', { window: 'win-web-00001' }).call(API.listTurnRequests, { params: { id: chat.id } })).items).toEqual([])
      // answered from that window only (another window of the same person: refused, the card stays)
      const elsewhere = await h.req('alice', `/api/turns/${r.turnId}/answer`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mycel-window': 'win-web-00001' }, body: JSON.stringify({ kind: 'browser_site', requestId: card.data.request.requestId, decision: 'always' }) })
      expect(elsewhere.status).toBe(409)
      await h.api('alice', { window: DESK, client: 'desktop' }).call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'browser_site', requestId: card.data.request.requestId, decision: 'once' } })
      const u = await desk.next('message.created', (f) => f.data.chatId === chat.id && f.data.message.parentId === r.assistantMessage.id, 20_000)
      expect(u.data.message.content).toBe('Allow once')
      const a = await desk.next('message.created', (f) => f.data.chatId === chat.id && f.data.message.parentId === u.data.message.id, 20_000)
      await desk.next('message.done', (f) => f.data.messageId === a.data.message.id, 30_000)
      // the call ran again once, in that window's browser; "once" is not remembered
      expect(calls()).toBe(1)
      expect(h.ctx.db.query("SELECT host FROM browser_site_grants WHERE user_id = 'alice' AND host = '192.168.10.9'").all()).toEqual([])
    } finally { h.rt().safetyCardsWait = false; stop() }
  })

  test('shared screenshot: saved in the chat attachment folder, shown under the step, image goes to the engine', async () => {
    const stop = serve(desk, (c) => ({ callId: c.callId, ok: true, content: [{ type: 'image', mime: 'image/png', data: PNG, shareToChat: true }] }))
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const r = await send(fake({ tool: 'computer', args: { action: 'screenshot', save_to_disk: true } }, { say: 'shot' }))(chat.id)
      const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      const step = d.data.message.steps.find((s) => s.tool === 'computer')!
      expect(step.images?.length).toBe(1)
      const p = step.images![0]!.path
      expect(p).toStartWith(`users/alice/.attachments/${chat.id}/screenshot-`)
      expect(fs.readFileSync(path.join(h.team, p)).toString('base64')).toBe(PNG)
      expect(d.data.message.files).toBeNull() // not a "changed file" of the turn
    } finally { stop() }
  })

  test('screenshots follow "Send images, PDF pages and video frames to the AI" and count toward the turn\'s image budget, like a read', async () => {
    const stop = serve(desk, (c) => ({ callId: c.callId, ok: true, content: [{ type: 'text', text: 'shot' }, { type: 'image', mime: 'image/png', data: PNG, shareToChat: c.args.save_to_disk === true }] }))
    const ask = async (...ds: unknown[]) => {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const r = await send(fake(...ds))(chat.id)
      return (await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)).data.message
    }
    const shot = (save = false) => ({ tool: 'computer', args: { action: 'screenshot', ...(save ? { save_to_disk: true } : {}) }, inspectImages: true, sayResult: true })
    try {
      const on = JSON.parse((await ask(shot())).content)
      expect(on.images).toEqual([{ mimeType: 'image/png', magic: '89504e470d0a1a0a' }])
      // the switch off: no pixels for the model, a note (and that read_page gives the text); a screenshot the AI
      // chose to show the person is still shown under the step
      h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('aiVision', 'false') ON CONFLICT(key) DO UPDATE SET value = 'false'").run()
      try {
        const m = await ask(shot(true))
        const off = JSON.parse(m.content)
        expect(off.images).toEqual([])
        expect(off.text).toContain('does not send images to the AI')
        expect(off.text).toContain('read_page gives the page as text.')
        expect(m.steps.find((s) => s.tool === 'computer')!.images?.length).toBe(1)
      } finally { h.ctx.db.query("DELETE FROM settings WHERE key = 'aiVision'").run() }
    } finally { stop() }
    // the per-turn budget: this turn's requests pass the model proxy, which fits each request's pictures
    // (proxy/fit-images.ts), so screenshots go on past what one request may hold (VISION_TURN_IMAGES, the cap of a turn
    // the proxy does not fit) up to the safety cap. A batch result holds at most 20 images: six batches give 120
    const stopMany = serve(desk, (c) => ({ callId: c.callId, ok: true, content: Array.from({ length: 20 }, () => ({ type: 'image', mime: 'image/png', data: PNG })) }))
    try {
      const batch = (say: boolean) => ({ tool: 'browser_batch', args: { actions: [{ name: 'computer', input: { action: 'screenshot' } }] }, inspectImages: true, sayResult: say })
      const [first, sixth] = (await ask(batch(true), { say: ' | ' }, batch(false), batch(false), batch(false), batch(false), batch(true))).content.split(' | ').map((x) => JSON.parse(x))
      expect(first.images).toHaveLength(20)
      expect(VISION_TURN_IMAGES).toBe(90)
      expect(VISION_FITTED_IMAGES).toBeGreaterThan(120)
      expect(sixth.images).toHaveLength(20)
      expect(sixth.text).not.toContain('as many as one answer can hold')
    } finally { stopMany() }
  })

  test('long-poll fallback: a polling window gets the call and posts the result', async () => {
    const W = 'win-poll-0001'
    const api = h.api('alice', { window: W, client: 'desktop' })
    let polling = true
    const results: string[] = []
    const loop = (async () => {
      while (polling) {
        const r = await api.call(API.pollCalls, { query: { windowId: W, waitMs: 1000 } })
        for (const c of r.calls) {
          if (results.includes(c.callId)) continue
          results.push(c.callId)
          await api.call(API.postResult, { body: { callId: c.callId, ok: true, content: [{ type: 'text', text: `polled ${c.tool}` }] } })
        }
      }
    })()
    try {
      await Bun.sleep(100)
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const r = await send(fake({ tool: 'read_page', args: {}, sayResult: true }), { window: W, client: 'desktop' })(chat.id)
      const d = await web.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
      expect(d.data.message.content).toBe('polled read_page')
      expect(results.length).toBe(1)
      // a result for an unknown / foreign call is refused
      const bad = await h.req('bob', '/api/browser/results', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ callId: results[0], ok: true, content: [] }) })
      expect(bad.status).toBe(404)
    } finally { polling = false; await loop }
  })

  test('the window goes away during a call: browser_unavailable after the grace period; stop cancels open calls', async () => {
    const W = 'win-desk-0002'
    const d2 = await h.ws('alice', { windowId: W, client: 'desktop' })
    await d2.next('hello')
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(fake({ tool: 'get_page_text', args: {}, sayResult: true }), { window: W, client: 'desktop' })(chat.id)
    await d2.next('browser.call')
    d2.close()
    const d = await web.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
    expect(d.data.message.content).toContain('browser_unavailable')

    const d3 = await h.ws('alice', { windowId: W, client: 'desktop' })
    await d3.next('hello')
    const r2 = await send(fake({ tool: 'get_page_text', args: {}, sayResult: true }), { window: W, client: 'desktop' })(chat.id)
    const call = await d3.next('browser.call')
    await h.api('alice').call(API.stop, { params: { id: chat.id } })
    await d3.next('browser.cancel', (f) => f.data.callId === call.data.call.callId)
    const done = await web.next('message.done', (f) => f.data.messageId === r2.assistantMessage.id, 20_000)
    expect(done.data.status).toBe('stopped')
    d3.close()
  })

  test('a call is sent again when its window reconnects (deduped by callId on the window)', async () => {
    const W = 'win-desk-0003'
    const s1 = await h.ws('alice', { windowId: W, client: 'desktop' })
    await s1.next('hello')
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(fake({ tool: 'find', args: { query: 'Sign in' }, sayResult: true }), { window: W, client: 'desktop' })(chat.id)
    const first = await s1.next('browser.call')
    s1.close()
    await s1.closedWith()
    const s2 = await h.ws('alice', { windowId: W, client: 'desktop' })
    const again = await s2.next('browser.call', (f) => f.data.call.callId === first.data.call.callId)
    s2.send({ type: 'browser.result', result: { callId: again.data.call.callId, ok: true, content: [{ type: 'text', text: 'ref_3' }] } })
    s2.send({ type: 'browser.result', result: { callId: again.data.call.callId, ok: true, content: [{ type: 'text', text: 'duplicate' }] } })
    const d = await web.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
    expect(d.data.message.content).toBe('ref_3')
    s2.close()
  })
})

describe('office-network check', () => {
  test('private IPs and local names', async () => {
    for (const ip of ['10.1.2.3', '127.0.0.1', '172.20.0.1', '192.168.0.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect(privateIp(ip), ip).toBe(true)
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) expect(privateIp(ip), ip).toBe(false)
    expect(hostOf('example.com/path')).toBe('example.com')
    expect(hostOf('http://[fd00::1]:8080/')).toBe('fd00::1')
    expect(hostOf('javascript:alert(1)')).toBeNull()
    const resolve = async (h: string) => (h === 'wiki.acme.com' ? ['10.0.0.8'] : ['93.184.215.14'])
    expect(await isPrivateHost('wiki.acme.com', resolve)).toBe(true)
    expect(await isPrivateHost('example.com', resolve)).toBe(false)
    for (const n of ['localhost', 'printer', 'nas.local', 'jira.internal', 'x.home.arpa']) expect(await isPrivateHost(n, resolve), n).toBe(true)
    expect(urlsOf('browser_batch', { actions: [{ name: 'navigate', input: { url: 'a.com' } }, { name: 'computer', input: { action: 'screenshot' } }, { name: 'navigate', input: { url: 'back' } }] })).toEqual(['a.com'])
    expect(urlsOf('preview_start', { url: 'https://b.com' })).toEqual(['https://b.com'])
  })
})
