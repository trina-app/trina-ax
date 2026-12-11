// The one notice before a person's first use of a connection in a shared project, on the path production takes
// (docs/decisions/20261123-shared-connector-warning-once.md; owner 2026-11-30, a hosted team's Bright Data: "이거 진짜
// 매번 뜨네?"). The notice and the change card wait after the answer ends (chat/turn.ts cardLater): the press starts
// the next turn, which runs the waiting call again with the answer (replayCalls). b-shared-connector-warning runs with
// the cards waiting inside the call (the harness default), so this path had no test of the notice. Covered: two calls
// at once ask one notice; the press is kept for the project; the next message, and another chat of the project, show no
// notice, nor another shared project (once per person and connection since 2026-11-30); another member gets their own
// one notice; a connection whose address holds its key keeps the press.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'
import { FakeServices } from '../lib/fake-services'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { ALL_TOOLS, listToolAllows, sharedBind, toolAllowed, WARNED_PREFIX } from '../../server/src/integrations/connections/tool-allow'
import { getRow } from '../../server/src/integrations/connections/store'
import { strictSharedChats } from '../lib/strict-shared'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const RUN = 'team_brightdata__update_dataset'
const WARN_EN = 'Other people in this chat can also see what the AI gets from Bright Data.'
const WARN_KO = '이 채팅의 다른 사람도 Bright Data에서 가져온 내용을 볼 수 있어요.'

const KEY_A = 'a1b2c3d4-e5f6-4789-abcd-ef0123456789'
const KEY_B = 'b9c8d7e6-f5a4-4321-9876-0fedcba98765'
let h: Harness, svc: FakeServices, projectId = '', teamId = ''
const ws: Record<string, TestSocket> = {}
const win = (u: string) => `win-later-${u}`

beforeAll(async () => {
  h = await startHarness({ name: 'b-shared-connector-warning-later', askUserTimeoutMs: 3000, stallTimeoutMs: 60_000, safetyCardsWait: true })
  // the strict shared-chat rules are the subject here (a chat only one person wrote in: tests/unit/g-solo-chat.test.ts)
  strictSharedChats(h.ctx.db)
  for (const u of ['alice', 'bob']) { ws[u] = await h.ws(u, { windowId: win(u), client: 'desktop' }); await ws[u]!.next('hello') }
  projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  svc = new FakeServices()
  // as Bright Data marks it: a collection job at the service, not read-only, not destructive
  // a change at the team connection (since docs/decisions/20261210-connector-reads-no-ask.md a scraper is a read: its
  // card is not this file's subject)
  svc.tools = [...svc.tools, {
    name: 'update_dataset', title: 'Update Dataset', description: 'Starts a collection for the given inputs',
    inputSchema: { type: 'object', properties: { dataset_id: { type: 'string' }, input: { type: 'array', items: { type: 'object' } } }, required: ['dataset_id', 'input'] },
    annotations: { title: 'Update Dataset', readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }]
  integrationsOf(h.ctx, { net: svc.net() })
  // the key in the address, as the service's own setup page gives it
  const team = await h.api('carol').call(API.createTeamIntegration, { body: { kind: 'mcp', name: 'Bright Data', url: `${svc.base}/mcp-open?token=${KEY_A}`, auth: 'none', writePolicy: 'ask', access: { everyone: true, groups: [], users: [] } } as never })
  expect(team.status).toBe('connected')
  teamId = team.id
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); svc?.stop(); await h?.close() })

/** two calls of the AI at once (beside a sub-agent that keeps the run open), as a model asks for two pages together */
const twoAtOnce = (n: number) => fake({
  agents: [{ id: `a${n}`, type: 'general-purpose', description: 'wait', steps: [{ sleep: 400 }] }],
  alongside: [
    { tool: RUN, args: { dataset_id: 'posts', input: [{ url: `https://example.com/p/${n}` }] }, delay: 0 },
    { tool: RUN, args: { dataset_id: 'reels', input: [{ url: `https://example.com/reel/${n}` }] }, delay: 0 },
  ],
}, { say: 'done' })
const one = (n: number) => fake({ tool: RUN, args: { dataset_id: 'posts', input: [{ url: `https://example.com/p/${n}` }] }, sayResult: true })

/** Sends the message from the person's desktop window and presses every card that comes (its first button), in every
 * turn the presses start, until the chat is idle with no card left. The cards' questions, in order. */
async function run(user: string, chatId: string, content: string): Promise<string[]> {
  const from = ws[user]!.frames.length
  await h.api(user, { window: win(user), client: 'desktop' }).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const seen = new Set<string>()
  const cards: string[] = []
  let quiet = 0
  for (let i = 0; i < 600 && quiet <= 10; i++) {
    await Bun.sleep(50)
    let any = false
    for (const f of ws[user]!.frames.slice(from)) {
      if (f.type !== 'turn.request') continue
      const d = (f as unknown as { data: { turnId: string; request: { requestId: string; question: string; options: { value: string }[] } } }).data
      if (seen.has(d.request.requestId)) continue
      seen.add(d.request.requestId); any = true
      cards.push(d.request.question)
      await h.api(user, { window: win(user), client: 'desktop' }).call(API.answerTurn, { params: { id: d.turnId }, body: { kind: 'ask_user', requestId: d.request.requestId, answer: d.request.options[0]!.value } })
    }
    const open = (h.ctx.db.query('SELECT count(*) AS n FROM open_questions WHERE chat_id = ? AND answer IS NULL').get(chatId) as { n: number }).n
    quiet = !any && h.rt().runState(chatId) === 'idle' && open === 0 ? quiet + 1 : 0
  }
  expect(await waitFor(() => h.rt().runState(chatId) === 'idle', { timeoutMs: 10_000 })).toBe(true)
  return cards
}
const notices = (cards: string[]) => cards.filter((q) => q === WARN_EN || q === WARN_KO)
const changeCards = (cards: string[]) => cards.filter((q) => q.includes('Update Dataset'))
const ran = () => svc.calls.filter((c) => c.name === 'update_dataset').length
const seenRows = (user: string) => (h.ctx.db.query('SELECT tool FROM connector_tool_allow WHERE user_id = ?').all(user) as { tool: string }[]).filter((r) => r.tool.startsWith(WARNED_PREFIX)).map((r) => r.tool.slice(WARNED_PREFIX.length))

describe('the shared notice when cards wait after the answer (production)', () => {
  test('two calls at once ask one notice; after the press the project never shows it again, only the change card', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    const before = ran()
    const first = await run('alice', chat.id, twoAtOnce(1))
    expect(notices(first)).toEqual([WARN_EN])
    expect(first[0]).toBe(WARN_EN)
    // the change card after the notice (pressed with its first button, Allow: no Always kept here)
    expect(changeCards(first).length).toBeGreaterThanOrEqual(1)
    expect(ran()).toBeGreaterThan(before)
    expect(seenRows('alice')).toEqual(['*'])

    // the next message in the same chat: the change cards only
    const again = await run('alice', chat.id, twoAtOnce(2))
    expect(notices(again)).toEqual([])
    expect(changeCards(again).length).toBe(2)
    // and a single call
    const single = await run('alice', chat.id, one(3))
    expect(notices(single)).toEqual([])
    expect(changeCards(single).length).toBe(1)

    // another chat of the same project
    const other = await h.api('alice').call(API.createChat, { body: { projectId } })
    const there = await run('alice', other.id, one(4))
    expect(notices(there)).toEqual([])
    expect(changeCards(there).length).toBe(1)
    expect(seenRows('alice')).toEqual(['*'])
    // and another shared project: once per person and connection (owner 2026-11-30)
    const p2 = (await oldProject(h, 'alice', { name: 'Hawk', folderPath: 'projects/falcon', instructions: '' })).id
    await h.api('alice').call(API.updateProject, { params: { id: p2 }, body: { shareChats: true } })
    const elsewhere = await run('alice', (await h.api('alice').call(API.createChat, { body: { projectId: p2 } })).id, one(7))
    expect(notices(elsewhere)).toEqual([])
  })

  test('another member gets their own one notice (in their language), once', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    const first = await run('bob', chat.id, one(5))
    expect(notices(first)).toEqual([WARN_KO])
    const again = await run('bob', chat.id, one(6))
    expect(notices(again)).toEqual([])
    expect(seenRows('bob')).toEqual(['*'])
  })
})

// review of #855: the stored address keeps only a mark for its key (#809), so the binding also holds a short hash of the
// sealed key (never the key): another key in the same address (another account's) shows the notice again; saving the
// address as shown keeps it
describe('the notice and a key in the address', () => {
  test('the key is sealed and never in the binding; another key asks again; the address saved as shown does not', async () => {
    const row = () => h.ctx.db.query('SELECT url, url_secret_enc FROM integrations WHERE id = ?').get(teamId) as { url: string; url_secret_enc: string | null }
    expect(row().url).not.toContain(KEY_A)
    expect(row().url_secret_enc).toBeTruthy()
    const binds = () => (h.ctx.db.query("SELECT url FROM connector_tool_allow WHERE user_id = 'alice'").all() as { url: string }[]).map((r) => r.url)
    // alice pressed the notice in the first test: bound with the key's hash, never the key
    expect(binds().length).toBeGreaterThan(0)
    for (const b of binds()) { expect(b).not.toContain(KEY_A); expect(b).toMatch(/#k[0-9a-f]{16}$/) }
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    expect(notices(await run('alice', chat.id, one(20)))).toEqual([])
    // rows kept before the key's hash was in the binding (`<address>#<account>`): they are for this same key, so they
    // count and take the new binding, never wiped on the upgrade (re-review of #855)
    const now = binds()[0]!
    const old = now.replace(/#k[0-9a-f]{16}$/, '')
    h.ctx.db.query("UPDATE connector_tool_allow SET url = ? WHERE user_id = 'alice'").run(old)
    h.ctx.db.query("INSERT INTO connector_tool_allow (user_id, integration_id, tool, url, created_at) VALUES ('alice', ?, ?, ?, ?)").run(teamId, ALL_TOOLS, old, new Date().toISOString())
    expect(notices(await run('alice', chat.id, one(24)))).toEqual([])
    expect(toolAllowed(h.ctx.db, getRow(h.ctx.db, teamId)!, 'alice', 'update_dataset')).toBe(true)
    expect(binds().sort()).toEqual([now, now])
    // Settings lists and upgrades them the same way
    h.ctx.db.query("UPDATE connector_tool_allow SET url = ? WHERE user_id = 'alice'").run(old)
    expect(listToolAllows(h.ctx.db, 'alice').length).toBe(2)
    expect(binds().sort()).toEqual([now, now])
    h.ctx.db.query("DELETE FROM connector_tool_allow WHERE user_id = 'alice' AND tool = ?").run(ALL_TOOLS)
    // saved again as shown (the marks): the same key, no notice
    const shown = (await h.api('carol').call(API.listTeamIntegrations)).items.find((x: { id: string }) => x.id === teamId) as { url: string }
    await h.api('carol').call(API.updateIntegration, { params: { id: teamId }, body: { url: decodeURIComponent(shown.url) } as never })
    expect(notices(await run('alice', chat.id, one(21)))).toEqual([])
    // another key in the same address: a new binding, the notice once more
    const before = row().url_secret_enc
    await h.api('carol').call(API.updateIntegration, { params: { id: teamId }, body: { url: `${svc.base}/mcp-open?token=${KEY_B}` } as never })
    expect(row().url_secret_enc).not.toBe(before)
    expect(row().url).not.toContain(KEY_B)
    expect(notices(await run('alice', chat.id, one(22)))).toEqual([WARN_EN])
    expect(notices(await run('alice', chat.id, one(23)))).toEqual([])
  })
})

// re-review of #855: a connection saved with its key in the address before #809 is sealed once at start; the people's
// choices bound to the address as it was follow it (the owner's Bright Data `?token=`: the notice must not come back)
describe('sealing a saved key keeps the choices bound to it', () => {
  test('rows bound to the unsealed address take the sealed binding', async () => {
    const row = getRow(h.ctx.db, teamId)!
    const svc = integrationsOf(h.ctx)
    const raw = svc.realUrl(row)
    expect(raw).toContain('token=')
    // the connection as an older build kept it, and alice's rows bound to it
    h.ctx.db.query('UPDATE integrations SET url = ?, url_secret_enc = NULL WHERE id = ?').run(raw, teamId)
    const oldBind = sharedBind({ url: raw, account: row.account })
    h.ctx.db.query("UPDATE connector_tool_allow SET url = ? WHERE user_id = 'alice' AND integration_id = ?").run(oldBind, teamId)
    expect(svc.sealSavedAddressKeys()).toBe(1)
    const sealed = getRow(h.ctx.db, teamId)!
    expect(sealed.url).not.toContain('token=' + raw.split('token=')[1])
    const binds = (h.ctx.db.query("SELECT url FROM connector_tool_allow WHERE user_id = 'alice' AND integration_id = ?").all(teamId) as { url: string }[]).map((r) => r.url)
    expect(binds.length).toBeGreaterThan(0)
    for (const b of binds) expect(b).toBe(sharedBind(sealed))
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    expect(notices(await run('alice', chat.id, one(30)))).toEqual([])
  })
})
