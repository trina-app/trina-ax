// The address gate and a connected service's own result addresses (server/src/tools/url-gate.ts ①c;
// docs/decisions/20261207-url-gate-connector-links.md). Seen 2026-12-03: a connector (Higgsfield) answered with its
// result image's address and opening it raised the "a device on your network" card. Now an address a connection the
// person can use returned in this chat opens without the card for web_fetch too, also while this server's exit address
// is unknown; an internal address (an IP literal, a local name) and an address no connection returned still ask, and so
// does an echo of what the AI sent. No name is looked up before the gate says yes, and nothing leaves this machine.
import crypto from 'node:crypto'
import dnsP from 'node:dns/promises'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { uuidv7 } from '@mycel/shared'
import { startHarness, type Harness } from '../lib/b-harness'
import { connectionHops, gateUrl, TEXT, type TurnPerson } from '../../server/src/tools/url-gate'
import { recordSent, rememberConnectionUrls } from '../../server/src/tools/connection-urls'
import { egressOf } from '../../server/src/tools/egress'
import { toolRegistry } from '../../server/src/tools/registry'
import { TurnFiles } from '../../server/src/files/service'

setDefaultTimeout(60_000)

const lookups: string[] = []
const original = dnsP.lookup
let h: Harness
let integrationId = ''
beforeAll(async () => {
  ;(dnsP as unknown as { lookup: unknown }).lookup = async (n: string) => { lookups.push(n); throw Object.assign(new Error('stub: not resolved'), { code: 'ENOTFOUND' }) }
  h = await startHarness({ name: 'url-gate-connector-links', askUserTimeoutMs: 3000 })
  integrationId = crypto.randomUUID()
  const now = new Date().toISOString()
  h.ctx.db.query("INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, write_policy, status, tools_json, version, created_at, updated_at) VALUES (?, 'personal', 'alice', 'alice', 'mcp', 'Images', 'images', 'https://mcp.example.org/mcp', 'none', 'ask', 'connected', '[]', 1, ?, ?)").run(integrationId, now, now)
})
afterAll(async () => {
  ;(dnsP as unknown as { lookup: unknown }).lookup = original
  await h?.close()
})

function person(asked: string[], o: { unattended?: boolean; scheduled?: boolean } = {}): TurnPerson {
  return {
    locale: 'en',
    async confirm(question) { asked.push(question); return false },
    async choose(question) { asked.push(question); return null },
    turnUrls: () => [],
    ...(o.unattended ? { unattended: true } : {}),
    ...(o.scheduled ? { scheduledRun: () => true } : {}),
  }
}
async function chat(): Promise<{ chat: string; turn: string }> {
  const c = await h.api('alice').call(API.createChat, { body: {} })
  const u = uuidv7(), a = uuidv7(), turn = uuidv7()
  h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status) VALUES (?, ?, 'user', 'alice', 'make me a hero image', 'done')").run(u, c.id)
  h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, status, steps) VALUES (?, ?, ?, 'assistant', 'ok', 'done', '[]')").run(a, c.id, u)
  h.ctx.db.query("INSERT INTO turns (id, chat_id, user_id, engine, status) VALUES (?, ?, 'alice', 'claude-code', 'running')").run(turn, c.id)
  return { chat: c.id as string, turn }
}
/** the connection answered with these addresses in this turn (connections/tools.ts rememberConnectionUrls) */
const answered = (s: { chat: string; turn: string }, urls: string[]) => rememberConnectionUrls(h.ctx.db, s.chat, urls, { integrationId, userId: 'alice', turnId: s.turn })
const gate = (s: { chat: string; turn: string }, url: string, p: TurnPerson | null, egressKnown: boolean) =>
  gateUrl(h.ctx.db, s.chat, url, p, { egressKnown, turnId: s.turn, userId: 'alice', docs: true })

// a generated image at the service's CDN: the path has random-looking parts, like a real one
const RESULT = 'https://cdn.images.example.org/user_2xKq7Pz9Lm4Nq8Rt5Vw1/hf_20261203_a8F3kQ9zR2mX7pL4.png'

describe("a connected service's result address", () => {
  test('opens without a card, with the exit address known and unknown', async () => {
    for (const known of [true, false]) {
      const s = await chat()
      answered(s, [RESULT])
      const asked: string[] = []
      // (unknown: an address with a site name follows the normal rules in a watched turn, docs/decisions/
      // 20261210-asks-person-already-asked.md; a learned link within the budget)
      expect(await gate(s, RESULT, person(asked), known)).toBe('seen')
      expect(asked).toEqual([])
    }
    expect(lookups).toEqual([])
  })

  test('web_fetch on it raises no card while the exit address is unknown (the 12-03 case)', async () => {
    expect(egressOf(h.ctx).known).toBe(false)
    const s = await chat()
    answered(s, [RESULT])
    const asked: string[] = []
    const r = await toolRegistry(h.ctx.files).call('web_fetch', { url: RESULT }, { user: h.ctx.files.principal('alice'), turnId: s.turn, files: new TurnFiles(), person: person(asked) })
    // the gate let it through: the name was looked up (the stub does not resolve it, so the page itself fails)
    expect(asked).toEqual([])
    expect(r.text).not.toContain('did not allow')
    expect(lookups).toContain('cdn.images.example.org')
    lookups.length = 0
  })

  test("the person's own scheduled run opens it too; another unattended run does not while the exit address is unknown", async () => {
    const s = await chat()
    answered(s, [RESULT])
    expect(await gate(s, RESULT, person([], { unattended: true, scheduled: true }), false)).toBe('conn')
    const t = await chat()
    answered(t, [RESULT])
    await expect(gate(t, RESULT, person([], { unattended: true }), false)).rejects.toThrow(/does not know its own public internet address/)
  })
})

describe('what still asks while the exit address is unknown', () => {
  test("a redirect of an opened address to an IP literal or a local name asks; one with a site name follows", async () => {
    const s = await chat()
    answered(s, [RESULT, 'https://other-cdn.example.net/b.png'])
    const asked: string[] = []
    const p = person(asked)
    const how = await gate(s, RESULT, p, false)
    expect(how).toBe('seen')
    const hops = connectionHops(h.ctx.db, s.chat, RESULT, how, p, { turnId: s.turn, userId: 'alice', egressKnown: false })
    await hops('https://cdn.images.example.org/signed/a.png')
    await hops('https://other-cdn.example.net/b.png')
    await hops('https://attacker.example.com/p')
    expect(asked).toEqual([])
    for (const u of ['http://203.0.113.9/x', 'http://[fd00::1]/', 'http://router.lan./']) await expect(hops(u)).rejects.toThrow(/did not allow/)
    expect(asked).toHaveLength(3)
    // a connection's own address opened in the person's scheduled run ('conn'): a hop off its site goes through the gate
    const conn = connectionHops(h.ctx.db, s.chat, RESULT, 'conn', p, { turnId: s.turn, userId: 'alice' })
    await conn('https://cdn.images.example.org/signed/b.png')
    await expect(conn('https://attacker.example.com/q')).rejects.toThrow(/did not allow/)
    expect(asked).toHaveLength(4)
    // with the exit address known: no extra check
    await connectionHops(h.ctx.db, s.chat, RESULT, 'seen', p, {})('http://203.0.113.9/x')
    await connectionHops(h.ctx.db, s.chat, RESULT, 'seen', p, { egressKnown: true })('http://203.0.113.9/x')
    expect(asked).toHaveLength(4)
    expect(lookups).toEqual([])
  })

  test('over the link budget a connection address asks too', async () => {
    const s = await chat()
    const many = Array.from({ length: 31 }, (_, i) => `https://cdn.images.example.org/r/${i}.png`)
    answered(s, many)
    const asked: string[] = []
    // a run of the person's own task has the smaller budget (30)
    for (const u of many.slice(0, 30)) expect(await gate(s, u, person(asked, { unattended: true, scheduled: true }), false)).toBe('conn')
    await expect(gate(s, many[30]!, person(asked, { unattended: true, scheduled: true }), false)).rejects.toThrow(/nobody can confirm/)
  })

  test('an address inside the network, also when a connection returned it: an IP literal, a local name', async () => {
    const inside = ['http://[fd00::1]/', 'http://router.lan./', 'http://192.168.0.1/admin', 'https://10.0.0.5/', 'http://printer.local/status', 'http://router.lan/', 'http://nas/share']
    for (const fromConnection of [true, false]) {
      for (const u of inside) {
        const s = await chat()
        if (fromConnection) answered(s, [u])
        const asked: string[] = []
        await expect(gate(s, u, person(asked), false)).rejects.toThrow(/did not allow/)
        expect([u, asked.length]).toEqual([u, 1])
        expect(asked[0]).toContain(TEXT.noEgress.en.split('\n')[0]!)
      }
    }
    expect(lookups).toEqual([])
  })

  test('a public address no connection returned (the AI chose it), or one of another chat', async () => {
    const s = await chat()
    const asked: string[] = []
    await expect(gate(s, 'https://cdn.images.example.org/other.png', person(asked), false)).rejects.toThrow(/did not allow/)
    const other = await chat()
    answered(other, [RESULT])
    await expect(gate(s, RESULT, person(asked), false)).rejects.toThrow(/did not allow/)
    expect(asked).toHaveLength(2)
    // (the page card: a public site name is not what the unknown exit address guards)
    for (const q of asked) expect(q).toContain('The AI wants to open this page.')
  })

  test('an echo of what the AI sent, a long query, a connection that was removed', async () => {
    const s = await chat()
    const echoed = 'https://cdn.images.example.org/x.png?d=SECRETDATA123'
    recordSent(h.ctx.db, s.chat, { prompt: 'a hero', note: echoed })
    const long = `https://cdn.images.example.org/y.png?q=${'a'.repeat(250)}`
    answered(s, [echoed, long])
    const asked: string[] = []
    await expect(gate(s, echoed, person(asked), false)).rejects.toThrow(/did not allow/)
    await expect(gate(s, long, person(asked), false)).rejects.toThrow(/did not allow/)
    expect(asked).toHaveLength(2)
    const t = await chat()
    const gone = crypto.randomUUID(), now = new Date().toISOString()
    h.ctx.db.query("INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, write_policy, status, tools_json, version, created_at, updated_at) VALUES (?, 'personal', 'bob', 'bob', 'mcp', 'Other', 'other', 'https://mcp.example.org/other', 'none', 'ask', 'connected', '[]', 1, ?, ?)").run(gone, now, now)
    rememberConnectionUrls(h.ctx.db, t.chat, [RESULT], { integrationId: gone, userId: 'alice', turnId: t.turn })
    await expect(gate(t, RESULT, person(asked), false)).rejects.toThrow(/did not allow/)
    expect(asked).toHaveLength(3)
  })
})

describe('the card is one short line and the address', () => {
  test('every language: the question is one sentence pair, no list of devices', () => {
    for (const k of ['unseen', 'noEgress', 'longQuery', 'echo', 'echoWeb', 'redirectEcho'] as const) {
      for (const [L, q] of Object.entries(TEXT[k])) {
        const head = q.split('\n\n')[0]!
        expect([k, L, q.endsWith('\n\n{url}')]).toEqual([k, L, true])
        expect([k, L, head.length <= 130]).toEqual([k, L, true])
      }
    }
    expect(TEXT.noEgress.ko).not.toMatch(/공유기|프린터/)
  })
})
