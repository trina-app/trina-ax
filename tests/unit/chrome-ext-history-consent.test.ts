// Client review E-2 (2026-12-02): Chrome's `history` permission is one for the whole profile. A yes the person gave for
// the AI apps on this computer (standalone) must not let a team's AI search the history later, and a team's yes is for
// that link only (chrome-extension/src/history.ts searchHistory with { team }). A small chrome.* stands in here.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

type Frame = { type: string; id: string; outcome?: string; allowedAll?: true; permission?: boolean; waited?: true }
const store = new Map<string, unknown>()
let permission = false
let searches = 0
let opened = 0
let urls: string[] = []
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
    create: async (o: { url: string }) => { opened++; urls.push(o.url); return { id: 7 } },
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
  urls = []
  answer = null
})

/** one team search; the person answers the window with `answer` (null: no window expected) */
async function search(o: { team?: string; ask?: boolean; all?: 'ask' | 'yes'; sites?: true } = {}): Promise<Frame> {
  const frames: Frame[] = []
  const id = `s${Math.random()}`
  const f = { type: 'history.search' as const, id, text: '', max: 5, closed: false, ask: o.ask ?? true, deadline: Date.now() + 60_000, ...(o.all ? { all: o.all } : {}), ...(o.sites ? { sites: o.sites } : {}) }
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

  // review of #1530: their yes is given (local.ts), so a profile without Chrome's permission shows only Chrome's step
  test('the AI apps here, Chrome\'s permission missing: the one-button window (Chrome\'s step only), never a second yes', async () => {
    answer = true
    expect((await search()).outcome).toBe('ok')
    expect(urls[0]).toContain('mode=chrome')
    expect(urls[0]).toContain('who=local')
  })
})

// Trina's own AI: one yes of the person for every profile, kept on the server (docs/decisions/20261215-history-one-ask-all-profiles.md)
describe('history search: one yes for all profiles (`all`)', () => {
  test('`ask`: the window asks for every profile; its yes goes back to the server, never kept as this link\'s own', async () => {
    permission = true
    answer = true
    const r = await search({ team: 'link-1', all: 'ask' })
    expect(r).toMatchObject({ outcome: 'ok', allowedAll: true })
    expect(urls[0]).toContain('mode=all')
    expect(urls[0]).not.toContain('sites=')
    expect(store.has('historyTeamYes')).toBe(false)
    // the one question for sites and history (12-17): the window says sites too only when the server asks for it
    expect(await search({ team: 'link-1', all: 'ask', sites: true })).toMatchObject({ outcome: 'ok', allowedAll: true })
    expect(urls[1]).toContain('mode=all&sites=1')
    // an old per-link yes does not stand in for the person's yes
    store.set('historyTeamYes', 'link-1')
    store.set('historyTeamYesMigrated', true)
    expect(await search({ team: 'link-1', all: 'ask', ask: false })).toMatchObject({ outcome: 'needed', permission: true })
  })

  test('`yes`: searched with no window where Chrome allows it; elsewhere `needed` says Chrome\'s permission is missing, and its window is Chrome\'s only', async () => {
    permission = true
    expect((await search({ team: 'link-1', all: 'yes', ask: true })).outcome).toBe('ok')
    expect(opened).toBe(0)
    permission = false
    expect(await search({ team: 'link-1', all: 'yes', ask: false })).toMatchObject({ outcome: 'needed', permission: false })
    answer = true
    const r = await search({ team: 'link-1', all: 'yes' })
    expect(r.outcome).toBe('ok')
    expect(r.allowedAll).toBeUndefined()
    expect(urls[0]).toContain('mode=chrome')
  })

  test('without `all` (an MCP app): this profile\'s own window', async () => {
    permission = true
    store.set('historyTeamYesMigrated', true)
    answer = false
    await search({ team: 'link-1' })
    expect(urls[0]).toContain('mode=profile')
  })

  // review of #1511: a yes is only the one whose words the person read
  for (const first of ['profile', 'all'] as const) {
    test(`a search that needs another yes on the same link waits for its own window (${first} first)`, async () => {
      permission = true
      store.set('historyTeamYesMigrated', true)
      const frames: Frame[] = []
      const until = async (cond: () => boolean) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5)) }
      const base = { type: 'history.search' as const, text: '', max: 5, closed: false, ask: true, deadline: Date.now() + 60_000 }
      const second = first === 'all' ? 'profile' : 'all'
      const run = (id: string, mode: 'profile' | 'all') => mod.searchHistory({ ...base, id, ...(mode === 'all' ? { all: 'ask' as const } : {}) }, [], 0, (x) => frames.push(x as Frame), { team: 'link-1' })
      const a = run('A', first)
      await until(() => opened === 1)
      const b = run('B', second)
      await new Promise((r) => setTimeout(r, 30))
      // B did not join A's window
      expect(opened).toBe(1)
      expect(urls[0]).toContain(`mode=${first}`)
      mod.answerAsk('B', true) // not this window's search: ignored
      mod.answerAsk('A', true)
      await a
      await until(() => opened === 2)
      expect(urls[1]).toContain(`mode=${second}`)
      mod.answerAsk('B', true)
      await b
      const res = Object.fromEntries(frames.filter((f) => f.type === 'history.result').map((f) => [f.id, f]))
      // only the search whose window showed the all-profiles words says allowedAll
      expect(res.A).toMatchObject({ outcome: 'ok' })
      expect(res.B).toMatchObject({ outcome: 'ok' })
      expect(res[first === 'all' ? 'A' : 'B']!.allowedAll).toBe(true)
      expect(res[first === 'all' ? 'B' : 'A']!.allowedAll).toBeUndefined()
    })
  }

  test('the time runs out while another window is open: `waited`, not a window left unanswered', async () => {
    permission = true
    store.set('historyTeamYesMigrated', true)
    const frames: Frame[] = []
    const base = { type: 'history.search' as const, text: '', max: 5, closed: false, ask: true }
    const first = mod.searchHistory({ ...base, id: 'P', deadline: Date.now() + 60_000 }, [], 0, (x) => frames.push(x as Frame), { team: 'link-1' })
    try {
      for (let i = 0; i < 200 && opened < 1; i++) await new Promise((r) => setTimeout(r, 5))
      await mod.searchHistory({ ...base, id: 'W', all: 'ask', deadline: Date.now() + 1600 }, [], 0, (x) => frames.push(x as Frame), { team: 'link-1' })
      expect(frames.find((f) => f.id === 'W' && f.type === 'history.result')).toMatchObject({ outcome: 'needed', waited: true })
      expect(opened).toBe(1)
    } finally {
      // never left open: its 60 s timer would fire in a later test file, after chrome.* is gone
      mod.answerAsk('P', false)
      await first
    }
  })

  // the merge queue of 12-20: on Linux a timer may fire a moment before Date.now() reaches its time; the waiting search
  // then waited on for the other window's answer and missed its own deadline (here: every timer fires at once, before the
  // clock reaches its time)
  test('a timer that fires a moment early still ends the wait: `waited`, the other window untouched', async () => {
    permission = true
    store.set('historyTeamYesMigrated', true)
    const frames: Frame[] = []
    const base = { type: 'history.search' as const, text: '', max: 5, closed: false, ask: true }
    const first = mod.searchHistory({ ...base, id: 'P', deadline: Date.now() + 60_000 }, [], 0, (x) => frames.push(x as Frame), { team: 'link-1' })
    const real = globalThis.setTimeout
    try {
      for (let i = 0; i < 200 && opened < 1; i++) await new Promise((r) => setTimeout(r, 5))
      globalThis.setTimeout = ((fn: () => void) => real(fn, 0)) as typeof setTimeout
      const w = mod.searchHistory({ ...base, id: 'W', all: 'ask', deadline: Date.now() + 1600 }, [], 0, (x) => frames.push(x as Frame), { team: 'link-1' })
      const ended = await Promise.race([w.then(() => true), new Promise<boolean>((r) => real(() => r(false), 2000))])
      expect(ended).toBe(true)
      expect(frames.find((f) => f.id === 'W' && f.type === 'history.result')).toMatchObject({ outcome: 'needed', waited: true })
      expect(frames.find((f) => f.id === 'P' && f.type === 'history.result')).toBeUndefined()
    } finally {
      globalThis.setTimeout = real
      mod.answerAsk('P', false)
      await first
    }
  })
})
