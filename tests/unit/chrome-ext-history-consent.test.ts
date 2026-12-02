// Client review E-2 (2026-12-02): Chrome's `history` permission is one for the whole profile. A yes the person gave for
// the AI apps on this computer (standalone) must not let a team's AI search the history later, and a team's yes is for
// that link only (chrome-extension/src/history.ts searchHistory with { team }). A small chrome.* stands in here.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

type Frame = { type: string; id: string; outcome?: string }
const store = new Map<string, unknown>()
let permission = false
let searches = 0
let opened = 0
let answer: boolean | null = null
const g = globalThis as Record<string, unknown>
const had = g.chrome

const fake = {
  storage: { local: {
    get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => store.has(k)).map((k) => [k, store.get(k)])),
    set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) store.set(k, v) },
    remove: async (k: string) => { store.delete(k) },
  } },
  permissions: {
    contains: async () => permission,
    remove: async () => { permission = false; return true },
  },
  runtime: { getURL: (p: string) => `chrome-extension://x/${p}` },
  windows: {
    create: async () => { opened++; return { id: 7 } },
    update: async () => ({}),
    remove: async () => {},
  },
  history: { search: async () => { searches++; return [{ url: 'https://example.com/a', title: 'A', lastVisitTime: Date.now(), visitCount: 1 }] } },
}

let mod: typeof import('../../chrome-extension/src/history')
beforeAll(async () => {
  g.chrome = fake
  mod = await import('../../chrome-extension/src/history')
})
afterAll(() => { g.chrome = had })
beforeEach(() => {
  store.clear()
  permission = false
  searches = 0
  opened = 0
  answer = null
})

/** one team search; the person answers the window with `answer` (null: no window expected) */
async function search(o: { team?: string; ask?: boolean } = {}): Promise<Frame> {
  const frames: Frame[] = []
  const id = `s${Math.random()}`
  const f = { type: 'history.search' as const, id, text: '', max: 5, closed: false, ask: o.ask ?? true, deadline: Date.now() + 60_000 }
  await mod.searchHistory(f, [], 0, (x) => {
    frames.push(x as Frame)
    if (x.type === 'history.asking') queueMicrotask(() => {
      // the window's Allow asks Chrome; with the permission there, Chrome says yes at once
      if (answer) permission = true
      setTimeout(() => mod.answerAsk(id, answer === true), 5)
    })
  }, o.team === undefined ? {} : { team: o.team })
  return frames.at(-1)!
}

describe('history search: a yes per audience (E-2)', () => {
  test('a yes given for the AI apps here does not let a team search without its own yes', async () => {
    permission = true
    store.set('standalone', { on: true, history: true })
    answer = false
    expect((await search({ team: 'link-1' })).outcome).toBe('denied')
    expect(opened).toBe(1)
    expect(searches).toBe(0)
    // a scheduled run (no window) is told it is needed, never searched
    expect((await search({ team: 'link-1', ask: false })).outcome).toBe('needed')
    expect(searches).toBe(0)
  })

  test('the team\'s own yes holds for that link; another link asks again', async () => {
    permission = true
    store.set('standalone', { on: true, history: true })
    answer = true
    expect((await search({ team: 'link-1' })).outcome).toBe('ok')
    expect(opened).toBe(1)
    answer = null
    expect((await search({ team: 'link-1', ask: false })).outcome).toBe('ok')
    expect(opened).toBe(1)
    expect((await search({ team: 'link-2', ask: false })).outcome).toBe('needed')
  })

  test('unlinking or turning history off forgets the team\'s yes', async () => {
    permission = true
    store.set('historyTeamYes', 'link-1')
    store.set('historyTeamYesMigrated', true)
    await mod.forgetTeamHistoryYes()
    expect((await search({ team: 'link-1', ask: false })).outcome).toBe('needed')
    store.set('historyTeamYes', 'link-1')
    await mod.setHistoryAccess(false)
    expect(store.has('historyTeamYes')).toBe(false)
    expect(permission).toBe(false)
  })

  test('a link that had the permission before this rule keeps it when no standalone yes could have given it (once)', async () => {
    permission = true
    expect((await search({ team: 'link-1', ask: false })).outcome).toBe('ok')
    expect(store.get('historyTeamYes')).toBe('link-1')
    expect((await search({ team: 'link-9', ask: false })).outcome).toBe('needed')
  })

  test('one Allow answers one audience: a team search waiting while the window asks for the AI apps here gets its own window', async () => {
    const frames: Frame[] = []
    const base = { type: 'history.search' as const, text: '', max: 5, closed: false, ask: true, deadline: Date.now() + 60_000 }
    const until = async (cond: () => boolean) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5)) }
    const local = mod.searchHistory({ ...base, id: 'L' }, [], 0, (x) => frames.push(x as Frame))
    await until(() => opened === 1)
    const team = mod.searchHistory({ ...base, id: 'T' }, [], 0, (x) => frames.push(x as Frame), { team: 'link-1' })
    await new Promise((r) => setTimeout(r, 20))
    // the person allows the AI apps here; Chrome gives the permission
    permission = true
    mod.answerAsk('T', true) // not this window's search: ignored
    mod.answerAsk('L', true)
    await local
    await until(() => opened === 2)
    expect(opened).toBe(2)
    mod.answerAsk('T', false)
    await team
    expect(frames.filter((f) => f.type === 'history.result').map((f) => [f.id, f.outcome])).toEqual([['L', 'ok'], ['T', 'denied']])
  })

  test('the AI apps here (no team) use Chrome\'s permission after their own yes (local.ts checks it first)', async () => {
    permission = true
    expect((await search()).outcome).toBe('ok')
    expect(opened).toBe(0)
  })
})
