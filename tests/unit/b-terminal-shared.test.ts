// The desktop terminal in shared, project-shared and side chats, and terminal_files (docs/decisions/
// 20261201-terminal-shared-heavy-jobs.md; plan docs/AGENTS/plan/20261201-1543-terminal-always-shared.md "PR 2"). The
// owner: "공유세션은 왜 또 안되니? 메일도 보고 다 보는데." Covered: offered from the sender's own desktop app of terminal
// v3 only (not v2, not the web); the once-per-person notice before anything reaches the computer, kept across chats,
// listed and reset in Settings; the shared chat's title goes with the call; the step everyone sees says whose computer
// ran it and never holds the output; the answer's read record holds it as the sender's own (via 'terminal', hidden from
// people added later), also on the sender's later resumed answer; another member's turn never gets the output nor the
// sender's computer; a regenerate is its presser's own turn; terminal_files in (download tickets) and out (upload
// tickets, saved where the chat saves files); the server's refusals.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, BROWSER_UPLOAD_PATH, TERMINAL_FILES_PATH, type BrowserCall, type EngineId, type Message } from '@mycel/shared/api'
import { localizeStep, TERMINAL_BRIDGE_VERSION, TERMINAL_BRIDGE_VERSION_SHARED } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'
import { answerRecord, lateHides, type ParsedGroup } from '../../server/src/chat/shared-answers'
import { TERMINAL_AUDIT_ACTION } from '../../server/src/chat/terminal-tools'
import { strictSharedChats } from '../lib/strict-shared'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const WARN = 'Other people in this chat can also see what the AI reads from and runs in your terminal.'
const CANARY = 'TAB-CANARY-7f3a built in 3.2s'
const ALICE_DESK = 'win-alice-term3'
const ALICE_OLD = 'win-alice-term2'
const BOB_DESK = 'win-bob-term003'

let h: Harness
let aliceDesk: TestSocket, aliceOld: TestSocket, bobDesk: TestSocket, aliceWeb: TestSocket, bobWeb: TestSocket
const stops: (() => void)[] = []
/** what the desktop app got, per window */
const got: Record<string, BrowserCall[]> = {}

/** the desktop app: answers terminal calls; terminal_files out sends each file through its ticket */
function serve(sock: TestSocket, user: string, window: string) {
  const seen = new Set<string>()
  got[window] = []
  const timer = setInterval(() => {
    for (const f of sock.frames) {
      if (f.type !== 'browser.call' || seen.has(f.data.call.callId)) continue
      const call = f.data.call as BrowserCall
      seen.add(call.callId)
      got[window]!.push(call)
      sock.send({ type: 'browser.ack', callId: call.callId })
      void (async () => {
        if (call.tool === 'terminal_files' && Array.isArray(call.args.out)) {
          for (const o of call.args.out as { path: string; ticket: string }[]) {
            // the desktop app's own sign-in (its windows are bound to it: docs/decisions/20261201-window-session-binding.md);
            // another window of the same person (or none) gets 404, and the ticket stays usable (security review of #919)
            wrongWindow.push((await h.req(user, `${TERMINAL_FILES_PATH}/${o.ticket}`, { method: 'PUT', client: 'desktop', body: 'not this window', headers: { 'content-type': 'application/octet-stream', 'x-mycel-window': 'another-window-1' } })).status)
            await h.req(user, `${TERMINAL_FILES_PATH}/${o.ticket}`, { method: 'PUT', client: 'desktop', body: `bytes of ${o.path}`, headers: { 'content-type': 'application/octet-stream', 'x-mycel-window': window } })
          }
          sock.send({ type: 'browser.result', result: { callId: call.callId, ok: true, content: [{ type: 'text', text: 'Sent 1 file.' }], terminal: { outcome: 'copied' } } })
          return
        }
        if (call.tool === 'terminal_files' && Array.isArray(call.args.in)) {
          const names: string[] = []
          for (const i of call.args.in as { name: string; ticket: string }[]) {
            const r = await h.req(user, `${BROWSER_UPLOAD_PATH}/${i.ticket}`)
            if (r.ok) names.push(`${i.name}=${(await r.text()).length}`)
          }
          sock.send({ type: 'browser.result', result: { callId: call.callId, ok: true, content: [{ type: 'text', text: `Copied ${names.join(', ')}` }], terminal: { outcome: 'copied' } } })
          return
        }
        // a card nobody answered: the app says so (noanswer-*), or its answer never reaches the server (silent-*)
        if (String(call.args.command ?? '').startsWith('silent-')) return
        if (String(call.args.command ?? '').startsWith('noanswer-')) {
          sock.send({ type: 'browser.result', result: { callId: call.callId, ok: false, content: [{ type: 'text', text: 'The user did not answer within 3 minutes, so nothing was typed.' }], error: 'The user did not answer within 3 minutes, so nothing was typed.', terminal: { outcome: 'timeout' } } })
          return
        }
        sock.send({ type: 'browser.result', result: { callId: call.callId, ok: true, content: [{ type: 'text', text: `Tab t1: $ ${String(call.args.command ?? '')}\n${CANARY}` }], terminal: { outcome: call.tool === 'terminal_read' ? 'read' : 'ran', tab: 't1', ...(String(call.args.command ?? '').startsWith('sync-') ? { sync: { got: 3, sent: 5 } } : String(call.args.command ?? '').startsWith('nosync-') ? { sync: { got: 0, sent: 0 } } : {}) } } })
      })()
    }
  }, 20)
  stops.push(() => clearInterval(timer))
}

beforeAll(async () => {
  h = await startHarness({ name: 'b-terminal-shared', askUserTimeoutMs: 3000, stallTimeoutMs: 60_000 })
  // the strict shared-chat rules are the subject here (a chat only one person wrote in: tests/unit/g-solo-chat.test.ts)
  strictSharedChats(h.ctx.db)
  aliceWeb = await h.ws('alice'); await aliceWeb.next('hello')
  bobWeb = await h.ws('bob'); await bobWeb.next('hello')
  aliceDesk = await h.ws('alice', { windowId: ALICE_DESK, client: 'desktop', pane: TERMINAL_BRIDGE_VERSION_SHARED }); await aliceDesk.next('hello'); serve(aliceDesk, 'alice', ALICE_DESK)
  aliceOld = await h.ws('alice', { windowId: ALICE_OLD, client: 'desktop', pane: TERMINAL_BRIDGE_VERSION }); await aliceOld.next('hello'); serve(aliceOld, 'alice', ALICE_OLD)
  bobDesk = await h.ws('bob', { windowId: BOB_DESK, client: 'desktop', pane: TERMINAL_BRIDGE_VERSION_SHARED }); await bobDesk.next('hello'); serve(bobDesk, 'bob', BOB_DESK)
})
afterAll(async () => { for (const s of stops) s(); for (const s of [aliceDesk, aliceOld, bobDesk, aliceWeb, bobWeb]) s?.close(); await h?.close() })

/** the statuses of terminal_files out PUTs from a window the call did not go to */
const wrongWindow: number[] = []
const db = () => h.ctx.db
const newProject = async (name: string) => {
  const p = (await oldProject(h, 'alice', { name, folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: p }, body: { shareChats: true } })
  return p
}
const fromDesk = (user: string, window: string, chatId: string, content: string) =>
  h.api(user, { window, client: 'desktop' }).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
const doneOn = async (sock: TestSocket, chatId: string, messageId: string) => {
  const d = await sock.next('message.done', (f) => f.data.messageId === messageId, 30_000)
  await waitFor(() => !h.rt().activeTurn(chatId), { timeoutMs: 15_000 })
  return d.data.message as Message
}
const req = (f: { data: { request: unknown } }) => f.data.request as { requestId: string; question: string; options: { label: string; value: string }[] }
const cards = (sock: TestSocket, turnId: string) => sock.frames.filter((f) => f.type === 'turn.request' && (f as { data: { turnId?: string } }).data.turnId === turnId)
const RUN = (command: string) => fake({ tool: 'terminal_run', args: { command } }, { say: 'done' })
const toolsOf = (m: Message) => m.content.split(' | ')[0]!.split(',')
/** a desktop turn whose first card is the terminal notice, pressed */
async function runWithNotice(sock: TestSocket, user: string, window: string, chatId: string, content: string) {
  const started = await fromDesk(user, window, chatId, content)
  const card = await sock.next('turn.request', (f) => f.data.turnId === started.turnId, 15_000)
  const before = got[window]!.length
  await h.api(user).call(API.answerTurn, { params: { id: started.turnId }, body: { kind: 'ask_user', requestId: req(card).requestId, answer: 'once' } })
  return { started, card: req(card), before, done: await doneOn(sock, chatId, started.assistantMessage.id) }
}

describe('where the terminal tools are offered', () => {
  test('a shared project chat: from the sender\'s v3 app only; not from a v2 app, not from the web', async () => {
    const p = await newProject('Owl')
    const chat = await h.api('alice').call(API.createChat, { body: { projectId: p } })
    const tools = async (sock: TestSocket, window: string | null) => {
      const s = window ? await fromDesk('alice', window, chat.id, fake({ echo: 'tools' })) : await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ echo: 'tools' }), clientMessageId: cm(), attachmentIds: [] } })
      return (await doneOn(sock, chat.id, s.assistantMessage.id)).content.split(",")
    }
    const v3 = await tools(aliceDesk, ALICE_DESK)
    for (const t of ['terminal_read', 'terminal_run', 'terminal_stop', 'terminal_files']) expect(v3).toContain(t)
    expect(await tools(aliceOld, ALICE_OLD)).not.toContain('terminal_run')
    expect(await tools(aliceWeb, null)).not.toContain('terminal_run')
  })

  test('a private chat: v2 keeps run, read and stop; terminal_files needs v3; the heavy-job line comes with the tools', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const s2 = await fromDesk('alice', ALICE_OLD, chat.id, fake({ echo: 'tools' }))
    const t2 = (await doneOn(aliceOld, chat.id, s2.assistantMessage.id)).content.split(',')
    expect(t2).toContain('terminal_run')
    expect(t2).not.toContain('terminal_files')
    const s3 = await fromDesk('alice', ALICE_DESK, chat.id, fake({ echo: 'system' }))
    expect((await doneOn(aliceDesk, chat.id, s3.assistantMessage.id)).content).toContain('prefer the user\'s computer through the terminal tools')
    const web = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ echo: 'system' }), clientMessageId: cm(), attachmentIds: [] } })
    expect((await doneOn(aliceWeb, chat.id, web.assistantMessage.id)).content).not.toContain('prefer the user\'s computer through the terminal tools')
  })

  // engine parity (plan (j)): the tools are server tools in the turn's tool set, so Codex gets the same ones from the
  // same window (its tool list and the team server's enabled_tools); the API engine takes the same set
  // (tests/unit/b-terminal-off.test.ts covers where the set is off)
  test('a Codex turn from the desktop app gets the same terminal tools, in its list and in its enabled tools', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'codex' as EngineId } })
    const s1 = await fromDesk('alice', ALICE_DESK, chat.id, fake({ echo: 'tools' }))
    const listed = await doneOn(aliceDesk, chat.id, s1.assistantMessage.id)
    expect(listed.engine).toBe('codex')
    for (const t of ['terminal_read', 'terminal_run', 'terminal_stop', 'terminal_files']) expect(listed.content.split(',')).toContain(t)
    const s2 = await fromDesk('alice', ALICE_DESK, chat.id, fake({ echo: 'args' }))
    const argv = JSON.parse((await doneOn(aliceDesk, chat.id, s2.assistantMessage.id)).content) as string[]
    const entry = argv.find((x) => x.startsWith('mcp_servers.team.enabled_tools='))!
    const enabled = JSON.parse(entry.slice('mcp_servers.team.enabled_tools='.length)) as string[]
    for (const t of ['terminal_read', 'terminal_run', 'terminal_stop', 'terminal_files']) expect(enabled).toContain(t)
    // from the web, Codex gets none
    const w = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake({ echo: 'tools' }), clientMessageId: cm(), attachmentIds: [] } })
    expect((await doneOn(aliceWeb, chat.id, w.assistantMessage.id)).content.split(',')).not.toContain('terminal_run')
  })
})

describe('a run after a folder sync (final QA 12-07, FAIL-1)', () => {
  test('the counts stay with the words, the command is the command alone, and the step knows its call', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const s = await fromDesk('alice', ALICE_DESK, chat.id, RUN('sync-check  --all'))
    const done = await doneOn(aliceDesk, chat.id, s.assistantMessage.id)
    const call = got[ALICE_DESK]!.at(-1)!
    const step = done.steps!.find((x) => x.tool === 'terminal_run')!
    expect(step.label).toMatch(/ — Got 3 changes from the team, sent 5 · sync-check --all$/)
    expect(step.runCall).toBe(call.callId)
    expect(localizeStep(step, 'en').detail).toBe('sync-check --all')
  })
  test('nothing came or went: no counts on the step (Mac QA 12-06: "Got 0 changes from the team")', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const s = await fromDesk('alice', ALICE_DESK, chat.id, RUN('nosync-check'))
    const done = await doneOn(aliceDesk, chat.id, s.assistantMessage.id)
    const step = done.steps!.find((x) => x.tool === 'terminal_run')!
    expect(step.label).not.toContain('changes from the team')
    expect(step.label).not.toContain(' — ')
  })
})

describe('a run nobody answered (re-check of #1184, item 10)', () => {
  test("the app's own no answer: the step says it did not run, marked 답 없음", async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const s = await fromDesk('alice', ALICE_DESK, chat.id, RUN('noanswer-touch a.txt'))
    const done = await doneOn(aliceDesk, chat.id, s.assistantMessage.id)
    const step = done.steps!.find((x) => x.tool === 'terminal_run')!
    expect(step.label).toMatch(/ — No answer, so it did not run · noanswer-touch a.txt$/)
    expect(step.label).not.toContain('desktop app closed')
    expect(step.outcome?.end).toBe('unanswered')
  })

  test('the server gave up first while the app is still connected: no answer, never "app closed"; the app drops the call', async () => {
    const relay = h.rt().relay as unknown as { o: { callTimeoutMs: number } }
    const before = relay.o.callTimeoutMs
    relay.o.callTimeoutMs = 1500
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const s = await fromDesk('alice', ALICE_DESK, chat.id, RUN('silent-touch b.txt'))
      const done = await doneOn(aliceDesk, chat.id, s.assistantMessage.id)
      const call = got[ALICE_DESK]!.at(-1)!
      expect(call.args.command).toBe('silent-touch b.txt')
      const step = done.steps!.find((x) => x.tool === 'terminal_run')!
      expect(step.label).toMatch(/ — No answer, so it did not run · silent-touch b.txt$/)
      expect(step.label).not.toContain('desktop app closed')
      expect(step.outcome?.end).toBe('unanswered')
      // the app is told to drop it: a card still up goes, and a late press runs nothing
      expect(aliceDesk.frames.some((f) => f.type === 'browser.cancel' && (f as { data: { callId: string } }).data.callId === call.callId)).toBe(true)
    } finally {
      relay.o.callTimeoutMs = before
    }
  })
})

describe('a shared chat: the notice, the step, the read record', () => {
  test('the first use shows the notice once; nothing reaches the computer before the press; the call names the chat; the step says whose computer, never the output', async () => {
    const p = await newProject('Petrel')
    const chat = await h.api('alice').call(API.createChat, { body: { projectId: p } })
    db().query('UPDATE chats SET title = ? WHERE id = ?').run('Launch video', chat.id)
    const n = got[ALICE_DESK]!.length
    const r = await runWithNotice(aliceDesk, 'alice', ALICE_DESK, chat.id, RUN('npm run build'))
    expect(r.card.question).toBe(WARN)
    expect(r.card.options.map((o) => o.label)).toEqual(['Continue'])
    expect(r.before).toBe(n)
    expect(cards(bobWeb, r.started.turnId)).toEqual([])
    const call = got[ALICE_DESK]!.at(-1)!
    expect(call.tool).toBe('terminal_run')
    expect(call.shared).toEqual({ chat: 'Launch video' })
    // the step everyone sees: whose computer and the plain words, then the command (the web app opens it), no output on it
    const step = r.done.steps!.find((s) => s.tool === 'terminal_run')!
    expect(step.label).toBe("Ran on Alice Kim's computer: Make the result · npm run build")
    // the relay's id of the call: the desktop app that ran it shows its output in the opened step (final QA FAIL-1)
    expect(step.runCall).toBe(call.callId)
    expect(step.detail ?? '').not.toContain('TAB-CANARY')
    const stored = (db().query('SELECT steps, step_notes FROM messages WHERE id = ?').get(r.done.id) as { steps: string; step_notes: string | null })
    expect(stored.steps).not.toContain('TAB-CANARY')
    expect(stored.step_notes ?? '').not.toContain('TAB-CANARY')
    // bob's view of the same answer: the same step, no output
    const bobView = (await h.api('bob').call(API.listMessages, { params: { id: chat.id }, query: {} } as never) as { items: Message[] }).items.find((m) => m.id === r.done.id)!
    expect(JSON.stringify(bobView.steps)).toContain("Ran on Alice Kim's computer")
    expect(JSON.stringify(bobView.steps)).not.toContain('TAB-CANARY')
    // the read record: the sender's own, kept from people who join later
    const g = answerRecord(db(), r.done.id)!.reads.find((x) => x.s.some((s) => s.type === 'user' && s.via === 'terminal'))!
    expect(g.k).toBe(1)
    const parsed = (id: string): ParsedGroup[] => answerRecord(db(), id)!.reads.map((x) => ({ c: new Set(x.c), s: x.s, x: !!x.x, y: !!x.y, k: !!x.k }) as ParsedGroup)
    expect(lateHides(parsed(r.done.id), 'gina-later')).toBe(true)
    expect(lateHides(parsed(r.done.id), 'bob')).toBe(false)
    // her next answer (a resumed session) carries it too
    const next = await fromDesk('alice', ALICE_DESK, chat.id, fake({ echo: 'resume' }))
    const nd = await doneOn(aliceDesk, chat.id, next.assistantMessage.id)
    expect(nd.content).toBe('resumed=true')
    expect(lateHides(parsed(nd.id), 'gina-later')).toBe(true)
    // the audit row: no output
    const rows = db().query('SELECT detail FROM audit_log WHERE action = ? AND detail LIKE ?').all(TERMINAL_AUDIT_ACTION, `%${chat.id}%`) as { detail: string }[]
    expect(rows.length).toBeGreaterThan(0)
    expect(JSON.stringify(rows)).not.toContain('TAB-CANARY')
  })

  test('the notice is once per person, across chats and projects; Settings lists it and a reset shows it again', async () => {
    const p = await newProject('Quail')
    const chat = await h.api('alice').call(API.createChat, { body: { projectId: p } })
    const again = await fromDesk('alice', ALICE_DESK, chat.id, RUN('ls'))
    await doneOn(aliceDesk, chat.id, again.assistantMessage.id)
    expect(cards(aliceDesk, again.turnId)).toEqual([])
    const row = (await h.api('alice').call(API.listAiAllowances)).items.find((a) => a.kind === 'connector_tool' && a.connection === 'Terminal')!
    expect(row).toMatchObject({ id: 'oseen:terminal:*', shared: true })
    await h.api('alice').call(API.deleteAiAllowance, { params: { id: row.id } })
    expect(db().query("SELECT 1 FROM card_always_allow WHERE user_id = 'alice' AND kind LIKE 'seen:terminal:%'").get()).toBeNull()
    const r = await runWithNotice(aliceDesk, 'alice', ALICE_DESK, chat.id, RUN('ls'))
    expect(r.card.question).toBe(WARN)
  })

  test('no answer to the notice: nothing reaches the computer, audited as the notice declined', async () => {
    db().query("DELETE FROM card_always_allow WHERE user_id = 'alice' AND kind LIKE 'seen:terminal:%'").run()
    const p = await newProject('Rail')
    const chat = await h.api('alice').call(API.createChat, { body: { projectId: p } })
    const n = got[ALICE_DESK]!.length
    const s = await fromDesk('alice', ALICE_DESK, chat.id, RUN('make'))
    await aliceDesk.next('turn.request', (f) => f.data.turnId === s.turnId, 15_000)
    await doneOn(aliceDesk, chat.id, s.assistantMessage.id)
    expect(got[ALICE_DESK]!.length).toBe(n)
    const row = db().query('SELECT detail FROM audit_log WHERE action = ? AND detail LIKE ? ORDER BY id DESC').get(TERMINAL_AUDIT_ACTION, `%${s.turnId}%`) as { detail: string }
    expect(JSON.parse(row.detail)).toMatchObject({ result: 'server_rule', reason: 'notice declined' })
  })

  test("another member's turn never gets the output nor the sender's computer; a regenerate is its presser's own turn", async () => {
    const p = await newProject('Swift')
    const chat = await h.api('alice').call(API.createChat, { body: { projectId: p } })
    db().query("INSERT OR IGNORE INTO card_always_allow (user_id, kind, created_at) VALUES ('alice', 'seen:terminal:*', ?)").run(new Date().toISOString())
    const a = await fromDesk('alice', ALICE_DESK, chat.id, RUN('npm test'))
    const ad = await doneOn(aliceDesk, chat.id, a.assistantMessage.id)
    expect(ad.content).not.toContain('TAB-CANARY')
    const nAlice = got[ALICE_DESK]!.length
    // bob's turns: his prompt, his message and his history hold none of alice's terminal output
    for (const what of ['system', 'message', 'history']) {
      const s = await fromDesk('bob', BOB_DESK, chat.id, fake({ echo: what }))
      expect((await doneOn(bobDesk, chat.id, s.assistantMessage.id)).content).not.toContain('TAB-CANARY')
    }
    // bob's own run goes to bob's computer, behind bob's own notice, never alice's
    const b = await runWithNotice(bobDesk, 'bob', BOB_DESK, chat.id, RUN('pwd'))
    expect(b.card.question).toBe('이 채팅의 다른 사람도 AI가 내 터미널에서 읽고 실행한 내용을 볼 수 있어요.')
    expect(got[BOB_DESK]!.at(-1)!.args.command).toBe('pwd')
    expect(got[ALICE_DESK]!.length).toBe(nAlice)
    // bob regenerates his own answer from his computer: his turn, his window
    const nBob = got[BOB_DESK]!.length
    const re = await h.api('bob', { window: BOB_DESK, client: 'desktop' }).call(API.regenerate, { params: { id: chat.id, messageId: b.done.id }, body: {} })
    const turn = db().query('SELECT user_id, window_id FROM turns WHERE id = ?').get(re.turnId) as { user_id: string; window_id: string }
    expect(turn).toEqual({ user_id: 'bob', window_id: BOB_DESK })
    await doneOn(bobDesk, chat.id, re.assistantMessage.id)
    expect(got[BOB_DESK]!.length).toBe(nBob + 1)
    expect(got[ALICE_DESK]!.length).toBe(nAlice)
    // ...and he cannot regenerate alice's answer (a shared chat: one's own messages only)
    const no = await h.req('bob', `/api/chats/${chat.id}/messages/${ad.id}/regenerate`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, client: 'desktop' })
    expect(no.status).toBe(403)
  })
})

describe('terminal_files', () => {
  test('in: team files go as file_upload tickets the app fetches once', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const s = await fromDesk('alice', ALICE_DESK, chat.id, fake({ tool: 'terminal_files', args: { in: ['users/alice/todo.md'] }, sayResult: true }))
    const d = await doneOn(aliceDesk, chat.id, s.assistantMessage.id)
    const call = got[ALICE_DESK]!.at(-1)!
    expect(call.tool).toBe('terminal_files')
    const item = (call.args.in as { name: string; ticket: string; size: number; sha256: string }[])[0]!
    expect(item).toMatchObject({ name: 'todo.md' })
    expect(item.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(call.args).not.toHaveProperty('out')
    expect(d.content).toContain(`todo.md=${item.size}`)
    // single use
    expect((await h.req('alice', `${BROWSER_UPLOAD_PATH}/${item.ticket}`)).status).toBe(404)
    const row = db().query('SELECT detail FROM audit_log WHERE action = ? AND detail LIKE ? ORDER BY id DESC').get(TERMINAL_AUDIT_ACTION, `%${s.turnId}%`) as { detail: string }
    expect(JSON.parse(row.detail)).toMatchObject({ tool: 'terminal_files', result: 'copied', files: { dir: 'in', count: 1, names: ['todo.md'] } })
    // where it came from, its size and hash, as file_upload's audit line (security review of #919)
    expect(JSON.parse(row.detail).files.from).toBe(`users/alice/todo.md ${item.size} B sha256 ${item.sha256.slice(0, 16)}`)
  })

  test('out: each file comes once through its ticket and is saved in the person\'s own folder of a private chat, never over a file', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    fs.writeFileSync(path.join(h.team, 'users', 'alice', 'render.mp4'), 'old')
    const s = await fromDesk('alice', ALICE_DESK, chat.id, fake({ tool: 'terminal_files', args: { out: ['out/render.mp4'] }, sayResult: true }))
    const d = await doneOn(aliceDesk, chat.id, s.assistantMessage.id)
    const call = got[ALICE_DESK]!.at(-1)!
    const item = (call.args.out as { path: string; ticket: string }[])[0]!
    expect(item.path).toBe('out/render.mp4')
    expect(d.content).toContain('saved as users/alice/render (2).mp4')
    expect(wrongWindow.at(-1)).toBe(404)
    expect(fs.readFileSync(path.join(h.team, 'users', 'alice', 'render.mp4'), 'utf8')).toBe('old')
    expect(fs.readFileSync(path.join(h.team, 'users', 'alice', 'render (2).mp4'), 'utf8')).toBe('bytes of out/render.mp4')
    // the ticket was used up
    expect((await h.req('alice', `${TERMINAL_FILES_PATH}/${item.ticket}`, { method: 'PUT', body: 'again' })).status).toBe(404)
    expect(h.rt().relay.terminalOut.pendingBytes).toBe(0)
    const row = db().query('SELECT detail FROM audit_log WHERE action = ? AND detail LIKE ? ORDER BY id DESC').get(TERMINAL_AUDIT_ACTION, `%${s.turnId}%`) as { detail: string }
    expect(JSON.parse(row.detail)).toMatchObject({ tool: 'terminal_files', result: 'copied', files: { dir: 'out', count: 1, names: ['render.mp4'], saved: 1 } })
    expect(row.detail).not.toContain('bytes of')
  })

  test('the server refuses before anything goes: hidden paths, node_modules, .git, leaving the folder, both or neither, too many', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    for (const args of [{ out: ['.env'] }, { out: ['a/node_modules/x.js'] }, { out: ['.git/config'] }, { out: ['../secret.txt'] }, { out: ['/etc/passwd'] }, { in: ['users/alice/todo.md'], out: ['a.txt'] }, {}, { out: Array.from({ length: 21 }, (_, i) => `f${i}.txt`) }]) {
      const n = got[ALICE_DESK]!.length
      const s = await fromDesk('alice', ALICE_DESK, chat.id, fake({ tool: 'terminal_files', args, sayResult: true }))
      const d = await doneOn(aliceDesk, chat.id, s.assistantMessage.id)
      expect(got[ALICE_DESK]!.length).toBe(n)
      expect(d.content).toContain('Nothing was copied')
    }
  })
})
