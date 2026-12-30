// Integration (after merging the components): the pieces that only meet on main. A chat turn (B) offers C's tools
// (make_file, share_file, artifact, web_fetch) and runs them through C's registry with C's audit summaries;
// attachments uploaded through C's POST /api/uploads become part of a message B sends; the realtime hub (B)
// closes the sockets of exactly one session when A signs that session out.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, type ClientKind } from '@mycel/shared/api'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { FakeServices, MCP_KEY } from '../lib/fake-services'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { hwpPluginOn, setHwpPlugin } from '../lib/hwp-plugin'
import { employmentForm } from '../lib/hwpx'
import { HWP_PLUGIN_HINT, HWPX_GUIDE } from '../../server/src/chat/hwpx-guide'
import { labeledPath } from '@mycel/shared'
import { mp4Available } from '../../server/src/promo-video/render'

// a team path as the cards say it (server/src/chat/place-words.ts; docs/DECISIONS.md "Plain words in errors, cards and steps")
const W = (p: string) => labeledPath(p.replace(/\/+$/, ''), 'en', 'alice', ' › ')

setDefaultTimeout(30_000)
// the harness's session carries whatever client the test names; the app list in ClientKind has no Slack (a Slack turn arrives by the connector)
const SLACK = 'slack' as unknown as ClientKind
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')

let h: Harness
let alice: TestSocket
beforeAll(async () => {
  // A card stays open for askUserTimeoutMs from the moment it is made. The tests below answer it a few awaits later, and
  // on a loaded CI runner those awaits can take more than the old 3 s: the card then expired before the answer and the turn
  // ended without the refusal under test. No test here needs a card to expire, so it stays open as long as the stall guard.
  h = await startHarness({ name: 'i-wiring', askUserTimeoutMs: 60_000, stallTimeoutMs: 60_000 })
  // edit_hwp and make_file .hwpx come with the HWP plugin (tools/hwp-writing.ts): on, but where a test turns it off
  hwpPluginOn(h.ctx)
  alice = await h.ws('alice', { windowId: 'win-i-main' })
  await alice.next('hello')
})
afterAll(async () => { alice?.close(); await h.close() })

describe('B turns use C tools', () => {
  test('a web turn is offered the file tools, B tools and every C tool (set_title: a new chat\'s first message)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await ask(h, alice, 'alice', chat.id, fake({ echo: 'tools' }))
    // save_promo_video only where this server can render the MP4 (promo-video/render.ts mp4Available: a Mac dev server)
    const offered: string[] = r.done.content.split(',')
    expect(offered.includes('save_promo_video')).toBe(mp4Available(h.ctx))
    expect(offered.filter((n) => n !== 'save_promo_video')).toEqual(['artifact', 'artifact_doc', 'ask_user', 'change_folder_access', 'change_group_members', 'change_project_members', 'comment_docx', 'connect_service', 'copy_files', 'create_group', 'create_project', 'delete_files', 'edit', 'edit_files', 'edit_hwp', 'edit_office', 'edit_pdf', 'find_skills', 'forget', 'glob', 'grep', 'intro_deck', 'list', 'looking_at', 'make_file', 'make_zip', 'merge_pdfs', 'move_files', 'move_skill', 'my_folders', 'post_to_room', 'promo_video', 'promo_video_versions', 'query_data', 'read', 'remember', 'rename_file', 'rename_files', 'resize_images', 'room_file', 'room_read', 'rooms', 'save_connector_file', 'save_room_file', 'save_url', 'schedule_create', 'schedule_delete', 'schedule_list', 'search_chats', 'set_title', 'share_file', 'share_folder', 'share_with_person', 'shared_with_me', 'skill', 'skill_files', 'split_pdf', 'stamp_pdf', 'stop_sharing', 'todo_write', 'trina_docs', 'unzip_file', 'web_fetch', 'who_can_open', 'write'])
  })

  test('Hangul writing follows the HWP plugin in a turn: off, no edit_hwp and no .hwpx in the instructions, make_file .hwpx refused before any card; on again, both back', async () => {
    fs.mkdirSync(path.join(h.team, 'users', 'alice'), { recursive: true })
    fs.writeFileSync(path.join(h.team, 'users', 'alice', 'hwp-memo.md'), 'words only alice may read\n')
    setHwpPlugin(h.ctx, false)
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      // after reading a personal file, a save to shared/ would ask the person first (a wider audience): refused before that
      const r = await ask(h, alice, 'alice', chat.id, fake(
        { echo: 'tools' }, { say: ' | ' }, { echo: 'system' }, { say: ' | ' },
        { tool: 'read', args: { file_path: 'users/alice/hwp-memo.md' } },
        { tool: 'make_file', args: { content: '# 보고서\n\n본문\n', format: 'hwpx', output: 'shared/hwp-report' }, sayResult: true },
      ))
      const [tools, system, made] = r.done.content.split(' | ')
      expect(tools!.split(',')).toContain('make_file')
      expect(tools!.split(',')).not.toContain('edit_hwp')
      expect(system).toContain('To produce Word / PowerPoint / Excel / PDF files')
      // no Hangul format or guide, only where to get it (docs/decisions/20261125-hwp-plugin-hint.md)
      expect(system).not.toContain('Hangul (.hwpx)')
      expect(system).not.toContain(HWPX_GUIDE)
      expect(system).not.toContain('edit_hwp')
      expect(system).toContain(HWP_PLUGIN_HINT.trim())
      expect(made).toContain('Making or filling Hangul documents (HWP, HWPX) needs the HWP plugin')
      expect(alice.frames.some((f) => f.type === 'turn.request' && f.data.turnId === r.started.turnId)).toBe(false)
      expect(fs.existsSync(path.join(h.team, 'shared', 'hwp-report.hwpx'))).toBe(false)
      const audit = h.ctx.db.query("SELECT summary, ok FROM tool_events WHERE turn_id = ? AND tool = 'make_file'").all(r.started.turnId) as { summary: string; ok: number }[]
      expect(audit).toEqual([{ summary: 'make_file -> refused: Hangul writing is off (HWP plugin)', ok: 0 }])
    } finally { setHwpPlugin(h.ctx, true) }
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const on = await ask(h, alice, 'alice', chat.id, fake({ echo: 'tools' }, { say: ' | ' }, { echo: 'system' }))
    const [tools, system] = on.done.content.split(' | ')
    expect(tools!.split(',')).toContain('edit_hwp')
    expect(system).toContain('Hangul (.hwpx)')
    expect(system).toContain('use edit_hwp')
    expect(system).not.toContain(HWP_PLUGIN_HINT.trim())
  })

  test('turned off during a turn: the next edit_hwp is refused before any card, nothing written', async () => {
    const form = 'users/alice/forms/hwp-form.hwpx'
    fs.mkdirSync(path.join(h.team, 'users', 'alice', 'forms'), { recursive: true })
    fs.writeFileSync(path.join(h.team, ...form.split('/')), employmentForm())
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    // on when the turn starts (edit_hwp is in its list); after reading a personal file, a new file in shared/ would ask
    // the person first (a wider audience).
    // The turn must stand still on its ask_user card while the plugin is turned off. Only a turn of these apps keeps the
    // card inside the tool call (open-questions.ts questionsWaitInCall); on the web the call returns at once and the turn
    // runs on to edit_hwp, which then raced the test's "turn it off" and, on a loaded runner, won it (plugin still on, so a
    // second card instead of the refusal). A Slack turn waits for the answer, so the order no longer depends on speed.
    const sent = await h.api('alice', { client: SLACK }).call(API.sendMessage, { params: { id: chat.id }, body: { content: fake(
      { tool: 'read', args: { file_path: form } },
      { tool: 'ask_user', args: { question: 'Go on?', options: [{ label: 'Yes', value: 'yes' }] } },
      { tool: 'edit_hwp', args: { file_path: form, changes: [{ find: '{{발급일}}', replace: '2026년 11월 4일' }], output: 'shared/hwp-filled' }, sayResult: true },
    ), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const card = await alice.next('turn.request', (f) => f.data.turnId === sent.turnId)
    setHwpPlugin(h.ctx, false)
    try {
      await h.api('alice').call(API.answerTurn, { params: { id: sent.turnId }, body: { kind: 'ask_user', requestId: card.data.request.requestId, answer: 'yes' } })
      const done = await alice.next('message.done', (f) => f.data.messageId === sent.assistantMessage.id, 20_000)
      expect(done.data.message.content).toContain('Making or filling Hangul documents (HWP, HWPX) needs the HWP plugin')
      expect(alice.frames.filter((f) => f.type === 'turn.request' && f.data.turnId === sent.turnId)).toHaveLength(1)
      expect(fs.existsSync(path.join(h.team, 'shared', 'hwp-filled.hwpx'))).toBe(false)
      const audit = h.ctx.db.query("SELECT summary, ok FROM tool_events WHERE turn_id = ? AND tool = 'edit_hwp'").all(sent.turnId) as { summary: string; ok: number }[]
      expect(audit).toEqual([{ summary: 'edit_hwp -> refused: Hangul writing is off (HWP plugin)', ok: 0 }])
    } finally { setHwpPlugin(h.ctx, true) }
  })

  test('a chat that goes on (a resumed session) is told when Hangul writing was turned on, and loses edit_hwp when it is turned off', async () => {
    const SEP = { say: ' | ' }
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    setHwpPlugin(h.ctx, false)
    try {
      const first = await ask(h, alice, 'alice', chat.id, fake({ echo: 'resume' }, SEP, { echo: 'system' }))
      const [resumed1, system] = first.done.content.split(' | ')
      expect(resumed1).toBe('resumed=false')
      expect(system).not.toContain('Hangul (.hwpx)')
      setHwpPlugin(h.ctx, true)
      // the message last: it holds this very text, separators included
      const second = await ask(h, alice, 'alice', chat.id, fake({ echo: 'resume' }, SEP, { echo: 'tools' }, SEP, { echo: 'message' }))
      const [resumed2, tools2, ...rest2] = second.done.content.split(' | ')
      const message2 = rest2.join(' | ')
      expect(resumed2).toBe('resumed=true')
      expect(message2).toContain('## Hangul documents')
      expect(message2).toContain('Hangul (.hwpx)')
      expect(message2).toContain('use edit_hwp')
      expect(tools2!.split(',')).toContain('edit_hwp')
      setHwpPlugin(h.ctx, false)
      const third = await ask(h, alice, 'alice', chat.id, fake({ echo: 'resume' }, SEP, { echo: 'tools' }, SEP, { echo: 'message' }))
      const [resumed3, tools3, ...rest3] = third.done.content.split(' | ')
      const message3 = rest3.join(' | ')
      expect(resumed3).toBe('resumed=true')
      expect(message3).not.toContain('## Hangul documents')
      expect(tools3!.split(',')).not.toContain('edit_hwp')
    } finally { setHwpPlugin(h.ctx, true) }
  })

  test('artifact from a turn: saved for the answer, artifact.updated, listed over REST, audited with C\'s summary', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await ask(h, alice, 'alice', chat.id, fake(
      { tool: 'artifact', args: { action: 'create', key: 'hello', type: 'html', title: 'Hello', content: '<p>hi</p>' }, sayResult: true },
    ))
    expect(r.done.content).toContain("Artifact 'hello' saved as version 1")
    const ev = await alice.next('artifact.updated', (f) => f.data.chatId === chat.id && f.data.status === 'done')
    expect(ev.data.messageId).toBe(r.started.assistantMessage.id)
    const list = await h.api('alice').call(API.listChatArtifacts, { params: { id: chat.id } })
    expect(JSON.stringify(list)).toContain('"key":"hello"')
    const audit = h.ctx.db.query("SELECT summary, ok FROM tool_events WHERE turn_id = ? AND tool = 'artifact'").all(r.started.turnId) as { summary: string; ok: number }[]
    expect(audit).toHaveLength(1)
    expect(audit[0]!.summary).toStartWith('artifact create hello v1')
    expect(audit[0]!.ok).toBe(1)
  })

  test('share_file checks the caller\'s access; invalid input is a tool error, not a crash', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await ask(h, alice, 'alice', chat.id, fake(
      { tool: 'share_file', args: { path: 'shared/glossary.md', mode: 'preview' }, sayResult: true },
      { say: ' | ' },
      { tool: 'share_file', args: { path: 'groups/finance', mode: 'preview' }, sayResult: true },
      { say: ' | ' },
      { tool: 'make_file', args: {}, sayResult: true },
    ))
    const [ok, hidden, bad] = r.done.content.split(' | ')
    // a file's preview link is its /f/<id> link (TC-3093)
    expect(ok).toMatch(/\/f\/[A-Za-z0-9_-]{22}/)
    expect(hidden).toMatch(/denied|not found/i)
    expect(bad).toContain('Invalid input')
  })
})

describe('C attachments in B messages', () => {
  test('a file uploaded with POST /api/uploads is attached to the sent message and readable by the turn', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const form = new FormData()
    form.set('chatId', chat.id)
    form.set('file', new File(['attached words'], 'note.txt', { type: 'text/plain' }))
    const up = await h.req('alice', '/api/uploads', { method: 'POST', body: form })
    expect(up.status).toBe(201)
    const att = await up.json() as { id: string; path: string }
    const sent = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ tool: 'read', args: { file_path: att.path }, sayResult: true }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [att.id] } })
    expect(sent.userMessage!.attachments.map((a) => a.id)).toEqual([att.id])
    const done = await alice.next('message.done', (f) => f.data.messageId === sent.assistantMessage.id, 20_000)
    expect(done.data.message.content).toContain('attached words')
  })

  // 2026-10-28: the AI answered "I can only save text files" when asked to put a PDF and images someone attached where
  // the team can see them. move_files does it, after one card from the server (never the AI's own ask_user).
  test('an attached image moved into a team folder from a turn: the server asks, the person allows, it moves', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const form = new FormData()
    form.set('chatId', chat.id)
    form.set('file', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], 'seal.png', { type: 'image/png' }))
    const up = await h.req('alice', '/api/uploads', { method: 'POST', body: form })
    expect(up.status).toBe(201)
    const att = await up.json() as { id: string; path: string }
    fs.mkdirSync(path.join(h.team, 'shared', 'company'), { recursive: true })
    const sent = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ tool: 'move_files', args: { paths: [att.path], to_folder: 'shared/company' }, sayResult: true }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    const card = await alice.next('turn.request', (f) => f.data.turnId === sent.turnId)
    const req = card.data.request
    if (req.kind !== 'ask_user') throw new Error(`expected the server's ask_user card, got ${req.kind}`)
    expect(req.origin).toBe('server')
    expect(req.question).toContain(W('shared/company'))
    expect(req.question).toContain('seal.png')
    await h.api('alice').call(API.answerTurn, { params: { id: sent.turnId }, body: { kind: 'ask_user', requestId: card.data.request.requestId, answer: 'allow' } })
    const done = await alice.next('message.done', (f) => f.data.messageId === sent.assistantMessage.id, 20_000)
    expect(done.data.message.content).toContain('-> shared/company/seal.png')
    expect(fs.readFileSync(path.join(h.team, 'shared', 'company', 'seal.png'))).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]))
    expect(fs.existsSync(path.join(h.team, ...att.path.split('/')))).toBe(false)
    expect(done.data.message.steps.map((s) => s.label)).toContain('Move files · shared/company')
  })
})

describe('A signs out one session, B closes only its sockets', () => {
  test('disconnectSession(sessionId) closes that session\'s windows and leaves the others open', async () => {
    const web = await h.ws('bob', { windowId: 'win-i-bob-web' })
    await web.next('hello')
    const desk = await h.ws('bob', { windowId: 'win-i-bob-desk', client: 'desktop' })
    await desk.next('hello')
    const hub = h.ctx.services.realtime
    // the test session service gives each (person, client kind) its own session id; read the web window's from the hub
    const users = (hub as unknown as { users: Map<string, { sockets: Map<string, { sessionId: string }> }> }).users
    const webSid = users.get('bob')!.sockets.get('win-i-bob-web')!.sessionId
    expect(users.get('bob')!.sockets.get('win-i-bob-desk')!.sessionId).not.toBe(webSid)
    hub.disconnectSession!(webSid, 'logout')
    await waitFor(() => !!web.closed, { timeoutMs: 3000 })
    expect(web.closed!.code).toBe(4401)
    // the closed window is told why first (the web shows "signed out elsewhere" instead of "session expired")
    const ended = web.frames.find((f) => f.type === 'session.ended')
    expect(ended && 'data' in ended && ended.data).toEqual({ reason: 'logout' })
    expect(desk.closed).toBeFalsy()
    expect(desk.frames.some((f) => f.type === 'session.ended')).toBe(false)
    // not kept for replay: a window of the person's other session resuming from before it must not sign itself out
    const again = await h.ws('bob', { windowId: 'win-i-bob-desk2', client: 'desktop', epoch: h.ctx.epoch, after: 0 })
    await again.next('hello')
    await new Promise((r) => setTimeout(r, 200))
    expect(again.frames.some((f) => f.type === 'session.ended')).toBe(false)
    expect(again.closed).toBeFalsy()
    again.close()
    desk.close()
  })

  test('disconnectUser (password changed, account disabled) ends every window of the person with session.ended', async () => {
    const a = await h.ws('carol', { windowId: 'win-i-carol-a' })
    await a.next('hello')
    const b = await h.ws('carol', { windowId: 'win-i-carol-b', client: 'desktop' })
    await b.next('hello')
    h.ctx.services.realtime.disconnectUser('carol', 'disabled')
    for (const s of [a, b]) {
      await waitFor(() => !!s.closed, { timeoutMs: 3000 })
      expect(s.closed!.code).toBe(4401)
      const ended = s.frames.find((f) => f.type === 'session.ended')
      expect(ended && 'data' in ended && ended.data).toEqual({ reason: 'disabled' })
    }
  })
})

// 2026-10-28: the founder gave the AI an API key for AI PM and asked it to keep using it; it had nowhere to keep it and
// no tool to send it. A connection made in Settings gives the turn that service's tools; a call that changes something
// asks on the server's own card first.
describe('external-service connections in a turn', () => {
  test('a turn calls a connected MCP server\'s tool; a write asks on the server\'s card; the step names the service', async () => {
    const services = new FakeServices()
    try {
      integrationsOf(h.ctx, { net: services.net() })
      const c = await h.api('alice').call(API.createIntegration, { body: { kind: 'mcp', name: 'Tasks', url: `${services.base}/mcp-key`, auth: 'bearer', secret: MCP_KEY, writePolicy: 'ask' } })
      expect(c.status).toBe('connected')
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const sent = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ echo: 'tools' }, { say: ' | ' }, { tool: 'my_tasks__create_task', args: { title: 'Quarterly plan' }, sayResult: true }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
      const card = await alice.next('turn.request', (f) => f.data.turnId === sent.turnId)
      const req = card.data.request
      if (req.kind !== 'ask_user') throw new Error(`expected the server's ask_user card, got ${req.kind}`)
      expect(req.origin).toBe('server')
      expect(req.question).toContain('Create a task in Tasks')
      // everything that is sent travels with the card, in full (docs/DECISIONS.md "Outbound web channels")
      expect(req.details?.[0]?.text).toBe(JSON.stringify({ title: 'Quarterly plan' }, null, 2))
      await h.api('alice').call(API.answerTurn, { params: { id: sent.turnId }, body: { kind: 'ask_user', requestId: req.requestId, answer: 'allow' } })
      const done = await alice.next('message.done', (f) => f.data.messageId === sent.assistantMessage.id, 20_000)
      const [tools, result] = done.data.message.content.split(' | ')
      expect(tools!.split(',')).toContain('my_tasks__create_task')
      expect(tools!.split(',')).toContain('my_tasks__search_tasks')
      expect(result).toContain('created task "Quarterly plan"')
      expect(result).toContain('<external_data source="Tasks">')
      expect(services.calls.at(-1)).toMatchObject({ name: 'create_task', args: { title: 'Quarterly plan' } })
      // the step names the service, the tool's title and its key input (docs/decisions/20261124-step-key-input.md)
      expect(done.data.message.steps.map((s) => s.label)).toContain('Tasks · Create a task · "Quarterly plan"')
      const audit = h.ctx.db.query('SELECT summary, ok FROM tool_events WHERE turn_id = ? AND tool = ?').get(sent.turnId, 'my_tasks__create_task') as { summary: string; ok: number }
      expect(audit).toEqual({ summary: 'my_tasks__create_task -> ok (29 chars) (confirmed by the user)', ok: 1 })
      expect(JSON.stringify(done.data.message)).not.toContain(MCP_KEY)
      await h.api('alice').call(API.deleteIntegration, { params: { id: c.id } })
    } finally { services.stop() }
  })

  // owner 2026-11-24: about 50 rows of "Bright Data · Search Engine" with no query or result. Each call's step names its
  // key input and says what came back, like Claude Code (docs/decisions/20261124-step-key-input.md)
  test('a connection\'s step names its key input and what came back; never a key', async () => {
    const services = new FakeServices()
    try {
      integrationsOf(h.ctx, { net: services.net() })
      const c = await h.api('alice').call(API.createIntegration, { body: { kind: 'mcp', name: 'Tasks', url: `${services.base}/mcp-key`, auth: 'bearer', secret: MCP_KEY, writePolicy: 'ask' } })
      services.results.search_tasks = { content: [{ type: 'text', text: JSON.stringify({ results: [{ t: 'a' }, { t: 'b' }, { t: 'c' }], next: null }) }] }
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const sent = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ tool: 'my_tasks__search_tasks', args: { q: 'YC Korea founders 2025', api_key: 'CANARY-step-key-77' } }, { tool: 'my_tasks__rpc_fail', args: {} }, { say: 'done' }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
      const done = await alice.next('message.done', (f) => f.data.messageId === sent.assistantMessage.id, 20_000)
      const steps = done.data.message.steps
      const search = steps.find((s) => s.tool === 'my_tasks__search_tasks')!
      expect(search.label).toBe('Tasks · Search tasks · "YC Korea founders 2025"')
      expect(search.outcome).toEqual({ count: 3 })
      // its end that is the key input, for a narrow screen's second line
      expect(search.key).toBe(' · "YC Korea founders 2025"')
      const failed = steps.find((s) => s.tool === 'my_tasks__rpc_fail')!
      expect(failed.status).toBe('error')
      expect(failed.outcome?.end).toBe('failed')
      expect(JSON.stringify(done.data.message)).not.toContain('CANARY-step-key-77')
      expect(JSON.stringify(done.data.message)).not.toContain(MCP_KEY)
      // as stored, too
      const stored = (await h.api('alice').call(API.listMessages, { params: { id: chat.id }, query: {} })).items.find((m) => m.id === sent.assistantMessage.id)!.steps
      expect(stored.find((s) => s.tool === 'my_tasks__search_tasks')).toMatchObject({ label: search.label, outcome: { count: 3 } })
      await h.api('alice').call(API.deleteIntegration, { params: { id: c.id } })
    } finally { services.stop() }
  })

  // the same everywhere a step comes from: Codex, a sub-task's own calls, a scheduled run (the owner, 2026-11-24)
  test('the key input and what came back: Codex, a sub-task and a scheduled run too', async () => {
    const services = new FakeServices()
    try {
      integrationsOf(h.ctx, { net: services.net() })
      const c = await h.api('alice').call(API.createIntegration, { body: { kind: 'mcp', name: 'Tasks', url: `${services.base}/mcp-key`, auth: 'bearer', secret: MCP_KEY, writePolicy: 'ask' } })
      services.results.search_tasks = { content: [{ type: 'text', text: JSON.stringify([{ t: 'a' }, { t: 'b' }]) }] }
      const call = (q: string) => ({ tool: 'my_tasks__search_tasks', args: { q } })
      const run = async (chat: { id: string }, content: string) => {
        const sent = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
        return (await alice.next('message.done', (f) => f.data.messageId === sent.assistantMessage.id, 30_000)).data.message.steps
      }
      // Codex (its MCP calls come as mcp_tool_call items)
      const codex = await run(await h.api('alice').call(API.createChat, { body: { engine: 'codex' } }), fake(call('codex founders'), { say: 'ok' }))
      expect(codex.find((s) => s.tool === 'my_tasks__search_tasks')).toMatchObject({ label: 'Tasks · Search tasks · "codex founders"', outcome: { count: 2 } })
      // a sub-task's own calls, under it, each result on its own call's step by the call's id (the second call's stream
      // line comes after its result: kept until the step is there)
      const sub = await run(await h.api('alice').call(API.createChat, { body: {} }), fake({ agents: [{ id: 'a1', type: 'general-purpose', description: 'look up', steps: [call('sub one'), { ...call('sub two'), lateLine: 500 }] }] }, { say: 'ok' }))
      const kids = sub.filter((s) => s.parentId && s.tool === 'my_tasks__search_tasks')
      expect(kids.map((s) => s.label).sort()).toEqual(['Tasks · Search tasks · "sub one"', 'Tasks · Search tasks · "sub two"'])
      for (const k of kids) expect(k.outcome).toEqual({ count: 2 })
      // a scheduled run
      const sch = h.rt().schedules.create('alice', { title: 'Founders check', prompt: fake(call('scheduled founders'), { say: 'ok' }), repeat: 'daily', time: '09:00' }, undefined,
        { allowedUrls: [], writeConnections: [], save: null, sources: [], personalSends: [] })
      const { chatId } = h.rt().schedules.runNow('alice', sch.id)
      await waitFor(() => { const t = h.ctx.db.query('SELECT status FROM turns WHERE chat_id = ?').get(chatId) as { status: string } | null; return !!t && ['done', 'error', 'stopped', 'interrupted'].includes(t.status) }, { timeoutMs: 60_000 })
      const m = h.ctx.db.query("SELECT steps FROM messages WHERE chat_id = ? AND role = 'assistant' ORDER BY rowid DESC LIMIT 1").get(chatId) as { steps: string }
      expect(JSON.parse(m.steps).find((s: { tool?: string }) => s.tool === 'my_tasks__search_tasks')).toMatchObject({ label: 'Tasks · Search tasks · "scheduled founders"', outcome: { count: 2 } })
      await h.api('alice').call(API.deleteIntegration, { params: { id: c.id } })
    } finally { services.stop() }
  })
})
