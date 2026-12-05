/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The popup's Connect, the extension's side (chrome-extension/src/pairing.ts, Chrome QA run 2 on 2026-11-30): one click
// opens one pair tab even though the grant and the popup both start it, Cancel on the team's page ends the wait with no
// error and no result tab, a closed pair tab ends it too, an address that does not answer or is not a team says so
// before any tab opens, a bare domain is a team address, and the side panel shows Markdown tables as tables.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { connectFailureKey } from '../../chrome-extension/src/pair-errors'
import { LOCALES, MESSAGES } from '../../chrome-extension/src/messages'
import { parse } from '../../chrome-extension/src/panel-md'

const store = (m: Map<string, unknown>) => ({
  get: async (k: string) => (m.has(k) ? { [k]: m.get(k) } : {}),
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) m.set(k, v) },
  remove: async (k: string) => { m.delete(k) },
})
const session = new Map<string, unknown>()
const local = new Map<string, unknown>()
let nextTab = 100
const created: { id: number; url: string }[] = []
const removed: number[] = []
/** host permissions the extension gave back after a Connect to an address that is not a team */
const givenBack: string[] = []
const listeners = {
  added: [] as ((p: { origins?: string[]; permissions?: string[] }) => void)[],
  updated: [] as ((id: number, change: { url?: string }) => void)[],
  removed: [] as ((id: number) => void)[],
}
;(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: { local: store(local), session: store(session) },
  permissions: { contains: async () => false, remove: async (p: { origins?: string[] }) => { givenBack.push(...(p.origins ?? [])); return true }, onAdded: { addListener: (f: never) => listeners.added.push(f) } },
  tabs: {
    create: async (o: { url: string }) => { const t = { id: nextTab++, url: o.url, index: 0, windowId: 1 }; created.push(t); return t },
    get: async (id: number) => ({ id, index: 0, windowId: 1 }),
    remove: async (id: number) => { removed.push(id) },
    onUpdated: { addListener: (f: never) => listeners.updated.push(f) },
    onRemoved: { addListener: (f: never) => listeners.removed.push(f) },
  },
  runtime: { id: 'ext', getURL: (p: string) => `chrome-extension://ext/${p}`, getManifest: () => ({ version: '0.0.0' }) },
  // the toolbar badge (state.ts refreshBadge): a WebSocket of an earlier test file may close late and call it (#1062)
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {}, setPopup: async () => {} },
}

/** what /api/health answers next (or throws): a team's by default */
let health: (url: string, init: RequestInit) => Promise<Response> = async () => Response.json({ ok: true, time: new Date().toISOString() })
const probed: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  probed.push(String(input))
  return health(String(input), init ?? {})
}) as typeof fetch

let pairing: typeof import('../../chrome-extension/src/pairing')
beforeAll(async () => {
  pairing = await import('../../chrome-extension/src/pairing')
  pairing.installPairingListeners(async () => {})
})
afterAll(() => { globalThis.fetch = realFetch })
afterEach(async () => {
  await pairing.cancelPairing()
  created.length = 0
  removed.length = 0
  givenBack.length = 0
  probed.length = 0
  health = async () => Response.json({ ok: true, time: new Date().toISOString() })
})
const settle = () => new Promise((r) => setTimeout(r, 30))
const pairTabs = () => created.filter((t) => t.url.includes('/connect-chrome?challenge='))

describe('one Connect click, one pair tab', () => {
  test('two starts side by side (the grant and the popup\'s message), the address slow to answer: one tab, one check', async () => {
    health = async () => { await Bun.sleep(40); return Response.json({ ok: true, time: '2026-11-30T00:00:00.000Z' }) }
    await Promise.all([pairing.startPairing('https://a.example.com', ''), pairing.startPairing('https://a.example.com', '')])
    expect(pairTabs().length).toBe(1)
    expect(probed).toEqual(['https://a.example.com/api/health'])
    expect(await pairing.pairState()).toEqual({ state: 'waiting', origin: 'https://a.example.com' })
  })

  test('the real order: the popup says what it wants, Chrome grants (onAdded) while the popup also sends pair', async () => {
    await pairing.wantPairing('https://b.example.com', 'Work')
    listeners.added.forEach((f) => f({ origins: ['https://b.example.com/*'] }))
    await pairing.startPairing('https://b.example.com', 'Work')
    await settle()
    expect(pairTabs().length).toBe(1)
    expect(removed).toEqual([])
  })

  test('another address while one waits: the first tab goes, the new one opens', async () => {
    await pairing.startPairing('https://c.example.com', '')
    const first = pairTabs()[0]!.id
    await pairing.startPairing('https://d.example.com', '')
    expect(pairTabs().length).toBe(2)
    expect(removed).toContain(first)
    expect(await pairing.pairState()).toEqual({ state: 'waiting', origin: 'https://d.example.com' })
  })
})

describe('Cancel and a closed tab end the wait', () => {
  test('Cancel on the team\'s page (done#cancelled): the tab goes, no result page, no error, back on Connect with "nothing was connected"', async () => {
    await pairing.startPairing('https://e.example.com', '')
    const tab = pairTabs()[0]!.id
    listeners.updated.forEach((f) => f(tab, { url: 'https://e.example.com/connect-chrome/done#cancelled' }))
    await settle()
    expect(removed).toContain(tab)
    expect(created.some((t) => t.url.includes('pair.html'))).toBe(false)
    // the popup says in one plain line that nothing was connected (QA run 3, A-04), in every language
    expect(await pairing.pairState()).toEqual({ state: 'cancelled' })
    for (const l of LOCALES) expect(MESSAGES[l].pairCancelled.length).toBeGreaterThan(5)
    // a new Connect right after it opens a new tab (the 10 s "same start" guard is cleared)
    await pairing.startPairing('https://e.example.com', '')
    expect(pairTabs().length).toBe(2)
  })

  test('the done page with no code (an old page, a broken address) still says it failed', async () => {
    await pairing.startPairing('https://f.example.com', '')
    const tab = pairTabs()[0]!.id
    listeners.updated.forEach((f) => f(tab, { url: 'https://f.example.com/connect-chrome/done#nothing' }))
    await settle()
    expect(created.some((t) => t.url.endsWith('pair.html#failed'))).toBe(true)
    expect(await pairing.pairState()).toEqual({ state: 'failed' })
  })

  test('the person closes the pair tab: back on Connect with no error', async () => {
    await pairing.startPairing('https://g.example.com', '')
    const tab = pairTabs()[0]!.id
    listeners.removed.forEach((f) => f(tab))
    await settle()
    expect(await pairing.pairState()).toEqual({ state: 'none' })
  })
})

describe('Cancel in the popup', () => {
  test('Cancel while the pair tab waits: "nothing was connected"; a new Connect clears it', async () => {
    await pairing.startPairing('https://h.example.com', '')
    await pairing.cancelPairing()
    expect(await pairing.pairState()).toEqual({ state: 'cancelled' })
    await pairing.startPairing('https://h.example.com', '')
    expect((await pairing.pairState()).state).toBe('waiting')
  })
})

describe('redeem leaves a one-time mark for the desktop app (QA run 3, A-75)', () => {
  const answer = { token: 'T'.repeat(43), linkId: 'l1', label: 'Work', user: { name: 'Ann', username: 'ann' }, team: { name: 'Acme' }, teamHosts: [] }
  test('the mark is in the install\'s own storage while the code is spent, sent with it, and gone after', async () => {
    const bodies: Record<string, unknown>[] = []
    let stored: unknown
    health = async (_u, init) => { bodies.push(JSON.parse(String(init.body))); stored = local.get('profileMark'); return Response.json(answer) }
    expect(await pairing.redeem('https://m.example.com', 'c'.repeat(43), 'v'.repeat(43), 'Work')).toBe('linked')
    expect(bodies.length).toBe(1)
    expect(typeof bodies[0]!.mark).toBe('string')
    expect(bodies[0]!.mark).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(stored).toBe(bodies[0]!.mark)
    expect(local.has('profileMark')).toBe(false)
    local.delete('link')
  })
  test('an older team refuses the field (400): sent once more without it', async () => {
    const bodies: Record<string, unknown>[] = []
    health = async (_u, init) => { const b = JSON.parse(String(init.body)); bodies.push(b); return b.mark ? new Response('{}', { status: 400 }) : Response.json(answer) }
    expect(await pairing.redeem('https://n.example.com', 'c'.repeat(43), 'v'.repeat(43), 'Work')).toBe('linked')
    expect(bodies.map((b) => 'mark' in b)).toEqual([true, false])
    local.delete('link')
  })
})

describe('an address that is not a team says so at once', () => {
  test('no answer (a name that does not exist): failed, unreachable, no tab', async () => {
    health = async () => { throw new TypeError('Failed to fetch') }
    await pairing.startPairing('https://no-such-team.invalid', '')
    expect(pairTabs()).toEqual([])
    expect(await pairing.pairState()).toEqual({ state: 'failed', reason: 'unreachable' })
    expect(connectFailureKey({ reason: 'unreachable' })).toBe('pairUnreachable')
  })

  test('another website (a page, a 404, JSON of another shape): failed, notTeam, no tab', async () => {
    for (const answer of [
      () => new Response('<!doctype html><title>Example Domain</title>', { headers: { 'content-type': 'text/html' } }),
      () => new Response('Not found', { status: 404 }),
      () => Response.json({ status: 'up' }),
    ]) {
      await pairing.cancelPairing()
      health = async () => answer()
      await pairing.startPairing('https://example.com', '')
      expect(pairTabs()).toEqual([])
      expect(await pairing.pairState()).toEqual({ state: 'failed', reason: 'notTeam' })
    }
    expect(connectFailureKey({ reason: 'notTeam' })).toBe('pairNotTeam')
  })

  test('a gateway saying the team server is down is "no answer"; the check sends no cookies and follows no redirect', async () => {
    let seen: RequestInit = {}
    health = async (_u, init) => { seen = init; return new Response('Bad gateway', { status: 502 }) }
    expect(await pairing.probeTeam('https://h.example.com')).toBe('unreachable')
    expect(seen.credentials).toBe('omit')
    expect(seen.cache).toBe('no-store')
    expect(seen.redirect).toBe('manual')
  })

  test('an address that never answers: unreachable after the timeout', async () => {
    health = (_u, init) => new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    expect(await pairing.probeTeam('https://slow.example.com', 50)).toBe('unreachable')
  })

  test('a failed Connect pressed again checks again (the network came back): the error stays only while it still fails', async () => {
    health = async () => { throw new TypeError('Failed to fetch') }
    await Promise.all([pairing.startPairing('https://i.example.com', ''), pairing.startPairing('https://i.example.com', '')])
    // no tab either way; each start checked (a repeat after a failure is never swallowed)
    expect(probed.length).toBe(2)
    expect(await pairing.pairState()).toEqual({ state: 'failed', reason: 'unreachable' })
    health = async () => Response.json({ ok: true, time: new Date().toISOString() })
    await pairing.startPairing('https://i.example.com', '')
    expect(await pairing.pairState()).toEqual({ state: 'waiting', origin: 'https://i.example.com' })
    await pairing.cancelPairing()
  })

  test('a redirect, 401 or 403 is not a team (most websites redirect /api/health: the 0.9.3 404 tab); no tab, the address is given back', async () => {
    const redirect = Object.defineProperty(new Response(null, { status: 200 }), 'type', { value: 'opaqueredirect' })
    for (const r of [redirect, new Response(null, { status: 302, headers: { location: 'https://www.example.com/' } }), new Response('no', { status: 401 }), new Response('no', { status: 403 }), new Response('<html>404</html>', { status: 404 }), new Response('<html>ok</html>', { status: 200 })]) {
      health = async () => r.clone()
      expect(await pairing.probeTeam('https://naver.example.com')).toBe('notTeam')
    }
    await pairing.wantPairing('https://mail.example.com', '')
    await pairing.startPairing('https://mail.example.com', '')
    expect(pairTabs()).toEqual([])
    expect(await pairing.pairState()).toEqual({ state: 'failed', reason: 'notTeam' })
    expect(givenBack).toEqual(['https://mail.example.com/*'])
  })

  test('the permission stays: the linked team\'s name (any port), an address allowed before this Connect, a team that did not answer', async () => {
    local.set('link', { origin: 'https://linked.example.com', token: 't', linkId: 'l', user: { id: 'u', name: 'U' }, team: { name: 'T' }, label: 'x' })
    health = async () => new Response('no', { status: 404 })
    await pairing.wantPairing('https://linked.example.com:8443', '')
    await pairing.startPairing('https://linked.example.com:8443', '')
    local.delete('link')
    session.set('heldBefore', { pattern: 'https://before.example.com/*', held: true })
    await pairing.startPairing('https://before.example.com', '')
    await pairing.wantPairing('https://down.example.com', '')
    health = async () => new Response('down', { status: 503 })
    await pairing.startPairing('https://down.example.com', '')
    expect(await pairing.pairState()).toEqual({ state: 'failed', reason: 'unreachable' })
    expect(givenBack).toEqual([])
    expect(pairTabs()).toEqual([])
  })

  test('older failures keep their sentence', () => {
    expect(connectFailureKey({ full: true })).toBe('linksFull')
    expect(connectFailureKey({})).toBe('pairFailed')
  })

  test('every language has both sentences, Korean in 해요체, and the address hint no longer asks for https://', () => {
    for (const l of LOCALES) {
      for (const k of ['pairUnreachable', 'pairNotTeam', 'badAddress'] as const) expect(MESSAGES[l][k].length).toBeGreaterThan(10)
      expect(MESSAGES[l].badAddress).not.toContain('https://')
    }
    for (const k of ['pairUnreachable', 'pairNotTeam'] as const) expect(MESSAGES.ko[k]).toMatch(/요\.$/)
  })
})

describe('a team address typed without https://', () => {
  test('a bare domain is the team\'s https origin; other schemes and accounts are not', () => {
    expect(pairing.teamOrigin('qa.trina.app')).toBe('https://qa.trina.app')
    expect(pairing.teamOrigin('  qa.trina.app/some/page ')).toBe('https://qa.trina.app')
    expect(pairing.teamOrigin('http://qa.trina.app')).toBeNull()
    expect(pairing.teamOrigin('ftp://qa.trina.app')).toBeNull()
    expect(pairing.teamOrigin('user:pw@qa.trina.app')).toBeNull()
    // Chrome keeps "not an address" as not%20an%20address: not a host name
    expect(pairing.teamOrigin('not an address')).toBeNull()
    expect(pairing.teamOrigin('https://not%20an%20address')).toBeNull()
    expect(pairing.teamOrigin('http://[::1]')).toBeNull()
    expect(pairing.plainHost('xn--9n2bp8q.example')).toBe(true)
    expect(pairing.plainHost('[::1]')).toBe(true)
  })

  test('the popup\'s address field is a plain text field: Chrome\'s own "Please enter a URL" never stops it', () => {
    const src = readFileSync(join(import.meta.dir, '../../chrome-extension/src/popup.ts'), 'utf8')
    expect(src).not.toMatch(/type: 'url'/)
    expect(src).toMatch(/inputMode: 'url'/)
    expect(src).toMatch(/noValidate: true/)
  })
})

describe('side panel Markdown tables', () => {
  test('header, separator with alignment, body rows, inline formatting in cells', () => {
    const b = parse('Prices:\n\n| Name | Price | Note |\n|:-----|------:|:----:|\n| **Tea** | 3 | `hot` |\n| Cake | 5 |\n\nAfter.')
    expect(b.map((x) => x.t)).toEqual(['p', 'table', 'p'])
    const t = b[1] as Extract<ReturnType<typeof parse>[number], { t: 'table' }>
    expect(t.align).toEqual(['left', 'right', 'center'])
    expect(t.head.map((c) => c[0])).toEqual([{ t: 'text', v: 'Name' }, { t: 'text', v: 'Price' }, { t: 'text', v: 'Note' }])
    expect(t.rows.length).toBe(2)
    expect(t.rows[0]![0]![0]!.t).toBe('strong')
    expect(t.rows[0]![2]![0]).toEqual({ t: 'code', v: 'hot' })
    // a short row is padded to the header's width
    expect(t.rows[1]!.length).toBe(3)
    expect(t.rows[1]![2]).toEqual([])
  })

  test('without outer pipes, an escaped pipe and a pipe inside code stay in the cell', () => {
    const b = parse('a | b\n--- | ---\nx \\| y | `p|q`')
    const t = b[0] as Extract<ReturnType<typeof parse>[number], { t: 'table' }>
    expect(t.t).toBe('table')
    expect(t.rows[0]![0]).toEqual([{ t: 'text', v: 'x | y' }])
    expect(t.rows[0]![1]).toEqual([{ t: 'code', v: 'p|q' }])
  })

  test('a line with a pipe and no separator stays text', () => {
    expect(parse('a | b\nc | d').map((x) => x.t)).toEqual(['p'])
    expect(parse('| a | b |\n| --- |').map((x) => x.t)).toEqual(['p'])
  })

  test('markup in a cell is text, a script link is no link', () => {
    const b = parse('| x |\n|---|\n| <img src=x onerror=alert(1)> [y](javascript:alert(1)) |')
    const cell = (b[0] as Extract<ReturnType<typeof parse>[number], { t: 'table' }>).rows[0]![0]!
    expect(cell.every((n) => n.t === 'text')).toBe(true)
    expect(cell.map((n) => (n as { v: string }).v).join('')).toContain('<img src=x onerror=alert(1)>')
  })

  test('the panel builds table cells from the tree (no innerHTML) and scrolls a wide table in its own box', () => {
    const src = readFileSync(join(import.meta.dir, '../../chrome-extension/src/panel.ts'), 'utf8')
    expect(src).toMatch(/case 'table': return tableNode\(b\)/)
    expect(src).not.toMatch(/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML/)
    const css = readFileSync(join(import.meta.dir, '../../chrome-extension/src/panel.css'), 'utf8')
    expect(css).toMatch(/\.md \.table-wrap \{[^}]*overflow-x: auto/)
  })
})

