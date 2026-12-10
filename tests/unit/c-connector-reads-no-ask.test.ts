// A connector tool that only reads is a read (server/src/integrations/connections/read-mark.ts readishTool; docs/
// decisions/20261210-connector-reads-no-ask.md; the owner, 2026-12-10, on a team Bright Data "Run Scraper" that asked
// every time: "진짜 스크래핑 왜 계속 묻지??"). Covered: the name rule (reads; deletes, shares, sends, a recipient, a
// destructive mark), and the scraper on a team connection with no annotations and marked read-only: no card in a chat
// only the person sees; in a shared project chat at most one card, which offers Always, and none after Always; a call
// whose own arguments name a recipient is a change.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'
import { FakeServices } from '../lib/fake-services'
import { warnedIn } from '../lib/shared-warned'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { readishTool } from '../../server/src/integrations/connections/read-mark'
import { strictSharedChats } from '../lib/strict-shared'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const POSTS = Array.from({ length: 20 }, (_, i) => `https://www.linkedin.com/posts/someone_${i}`)

let h: Harness
let svc: FakeServices
const ws: Record<string, TestSocket> = {}
let projectId: string
beforeAll(async () => {
  h = await startHarness({ name: 'c-connector-reads-no-ask', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000 })
  // the strict shared-chat rules are the subject here (a chat only one person wrote in: tests/unit/g-solo-chat.test.ts)
  strictSharedChats(h.ctx.db)
  for (const u of ['alice', 'bob']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  svc = new FakeServices()
  svc.tools = [...svc.tools,
    // as Bright Data's "Run Scraper" in the owner's screenshot: once with no annotations, once marked read-only
    { name: 'run_scraper', title: 'Run Scraper', description: 'Collects public pages', inputSchema: { type: 'object', properties: { urls: { type: 'array', items: { type: 'string' } } }, required: ['urls'] } },
    { name: 'run_scraper_ro', title: 'Run Scraper', description: 'Collects public pages', inputSchema: { type: 'object', properties: { urls: { type: 'array', items: { type: 'string' } } }, required: ['urls'] }, annotations: { readOnlyHint: true } }]
  integrationsOf(h.ctx, { net: svc.net() })
  const team = await h.api('carol').call(API.createTeamIntegration, { body: { kind: 'mcp', name: 'Bright Data', url: `${svc.base}/mcp-open`, auth: 'none', writePolicy: 'ask', access: { everyone: true, groups: [], users: [] } } as never })
  expect(team.status).toBe('connected')
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); svc?.stop(); await h?.close() })

const db = () => h.ctx.db
const calls = (name: string) => svc.calls.filter((c) => c.name === name).length
async function askCards(chatId: string, content: string, pick: (c: { question: string; options: { label: string; value: string }[] }) => string) {
  const started = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const seen = new Set<string>()
  const cards: { question: string; options: { label: string; value: string }[] }[] = []
  const timer = setInterval(() => {
    for (const f of ws.alice!.frames) {
      if (f.type !== 'turn.request') continue
      const d = (f as { data: { turnId: string; request: { requestId: string; question: string; options: { label: string; value: string }[] } } }).data
      if (d.turnId !== started.turnId || seen.has(d.request.requestId)) continue
      seen.add(d.request.requestId)
      cards.push(d.request)
      void h.api('alice').call(API.answerTurn, { params: { id: started.turnId }, body: { kind: 'ask_user', requestId: d.request.requestId, answer: pick(d.request) } }).catch(() => {})
    }
  }, 20)
  try {
    await ws.alice!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
    await waitFor(() => !h.rt().activeTurn(chatId), { timeoutMs: 15_000 })
    return cards
  } finally { clearInterval(timer) }
}
const no = (c: { options: { value: string }[] }) => c.options.at(-1)!.value
const always = (c: { options: { value: string }[] }) => (c.options.some((o) => o.value === 'always') ? 'always' : c.options[0]!.value)

describe('readishTool: a tool whose own name says it reads', () => {
  const r = (name: string, o: { title?: string; schema?: unknown; destructive?: true } = {}) => readishTool({ name, title: o.title ?? null, inputSchema: o.schema ?? { type: 'object' }, ...(o.destructive ? { destructive: true as const } : {}) })
  test('scrapers, searches and look-ups are reads; a generic word such as run does not change that', () => {
    for (const n of ['run_scraper', 'scrape_as_markdown', 'search_engine', 'get_linkedin_posts', 'get_messages', 'list_orders', 'fetch_page', 'crawl_site']) expect(r(n), n).toBe(true)
  })
  test('deletes, shares with people and sends to people are not; nor a recipient argument or a destructive mark', () => {
    for (const n of ['delete_records', 'search_and_delete', 'send_message', 'share_file', 'post_message', 'invite_user', 'get_and_forward', 'create_app', 'update_record']) expect(r(n), n).toBe(false)
    expect(r('search_people', { schema: { type: 'object', properties: { to: { type: 'string' } } } })).toBe(false)
    expect(r('run_scraper', { destructive: true })).toBe(false)
    expect(r('run_scraper', { title: 'Run scraper and email results' })).toBe(false)
  })
})

describe('the scraper on a team connection', () => {
  for (const tool of ['team_brightdata__run_scraper_ro', 'team_brightdata__run_scraper']) {
    const name = tool.split('__')[1]!
    test(`${name}: no card in a chat only the person sees`, async () => {
      db().query('DELETE FROM connector_tool_allow').run()
      const own = await h.api('alice').call(API.createChat, { body: {} })
      const n = calls(name)
      expect(await askCards(own.id, fake({ tool, args: { urls: POSTS }, sayResult: true }), no)).toEqual([])
      expect(calls(name)).toBe(n + 1)
    })
    test(`${name}: in a shared project chat at most one card, with Always, saying nothing of deleting or sending; none after Always`, async () => {
      db().query('DELETE FROM connector_tool_allow').run()
      warnedIn(db(), `p:${projectId}`)
      const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
      const n = calls(name)
      const cards = await askCards(chat.id, fake({ tool, args: { urls: POSTS }, sayResult: true }), always)
      expect(cards.length).toBeLessThanOrEqual(1)
      for (const c of cards) {
        expect(c.options.map((o) => o.value)).toContain('always')
        expect(c.question).not.toMatch(/remove something|open the account|send data out|deletes something/)
      }
      expect(calls(name)).toBe(n + 1)
      const other = await h.api('alice').call(API.createChat, { body: { projectId } })
      expect(await askCards(other.id, fake({ tool, args: { urls: POSTS.slice(0, 2) }, sayResult: true }), no)).toEqual([])
      expect(calls(name)).toBe(n + 2)
    })
  }
  test('a call whose own arguments name a recipient is a change: its card, no Always', async () => {
    db().query('DELETE FROM connector_tool_allow').run()
    warnedIn(db(), `p:${projectId}`)
    const chat = await h.api('alice').call(API.createChat, { body: { projectId } })
    const n = calls('run_scraper')
    const cards = await askCards(chat.id, fake({ tool: 'team_brightdata__run_scraper', args: { urls: POSTS, to: 'x@example.com' }, sayResult: true }), no)
    expect(cards.length).toBe(1)
    expect(cards[0]!.options.map((o) => o.value)).not.toContain('always')
    expect(calls('run_scraper')).toBe(n)
  })
})
