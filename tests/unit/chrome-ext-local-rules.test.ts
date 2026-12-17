/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// Standalone mode's site settings in the extension (chrome-extension/src/local-rules.ts, docs/decisions/
// 20261201-chrome-standalone-local-mcp.md): only this profile's own answers count, this computer is asked per port and
// never covered by "all sites", banking/payment/crypto never by "all sites" nor for scripts, tokens hidden in network
// bodies; and team calls keep their hard block on this computer (sites.ts, guard.ts).
import { describe, expect, test } from 'bun:test'
import { addOnce, applyDecision, askKind, EMPTY, maskTokens, mergeOffer, offerSites, offersAll, parseSettings, removeSite, rulesFor, scriptRefused, setTeamEverything, teamEverything } from '../../chrome-extension/src/local-rules'
import { allowed, checkUrl, loopbackKey } from '../../chrome-extension/src/sites'
import { documentSourceVerdict, requestVerdict } from '../../chrome-extension/src/guard'

const on = { ...EMPTY, on: true }

describe('rules come from this profile only', () => {
  test('rulesFor: the settings and the run\'s once-answers, nothing else', () => {
    const s = { ...on, sites: ['example.com'], office: ['10.0.0.5'], loopback: ['localhost:3000'], allSites: false }
    expect(rulesFor(s)).toEqual({ sites: ['example.com'], office: ['10.0.0.5'], loopback: ['localhost:3000'], ownSensitive: true })
    expect(rulesFor({ ...s, allSites: true }, { sites: ['a.com'], office: [], loopback: [] })).toEqual({ sites: ['example.com', 'a.com'], office: ['10.0.0.5'], loopback: ['localhost:3000'], anySite: true, ownSensitive: true })
  })
  test('parseSettings keeps only what it knows', () => {
    expect(parseSettings({ on: true, sites: ['a.com', 7, ''], allSites: 'yes', evil: 1 })).toEqual({ on: true, sites: ['a.com'], office: [], loopback: [], allSites: false, skip: [] })
    expect(parseSettings(null)).toEqual(EMPTY)
  })
})

describe('what the ask offers and keeps', () => {
  test('kinds', () => {
    expect(askKind('localhost:3000')).toBe('loopback')
    expect(askKind('127.0.0.1:8080')).toBe('loopback')
    expect(askKind('192.168.1.10')).toBe('office')
    expect(askKind('chase.com')).toBe('sensitive')
    expect(askKind('example.com')).toBe('site')
    expect(offersAll('site')).toBe(true)
    for (const k of ['loopback', 'office', 'sensitive'] as const) expect(offersAll(k)).toBe(false)
  })
  test('Always keeps the host in its own list; "all" only for a plain site; once and no keep nothing', () => {
    expect(applyDecision(on, 'example.com', 'always').sites).toEqual(['example.com'])
    expect(applyDecision(on, 'localhost:3000', 'always')).toMatchObject({ loopback: ['localhost:3000'], sites: [] })
    expect(applyDecision(on, '10.0.0.5', 'always')).toMatchObject({ office: ['10.0.0.5'], sites: [] })
    expect(applyDecision(on, 'example.com', 'all')).toMatchObject({ allSites: true, sites: ['example.com'] })
    // "all" on this computer or a bank is never "all sites": it keeps that one host
    expect(applyDecision(on, 'localhost:3000', 'all')).toMatchObject({ allSites: false, loopback: ['localhost:3000'] })
    expect(applyDecision(on, 'chase.com', 'all')).toMatchObject({ allSites: false, sites: ['chase.com'] })
    expect(applyDecision(on, 'example.com', 'once')).toEqual(on)
    expect(applyDecision(on, 'example.com', 'no')).toEqual(on)
    expect(addOnce({ sites: [], office: [], loopback: [] }, 'localhost:5173')).toEqual({ sites: [], office: [], loopback: ['localhost:5173'] })
  })
  test('remove; copying another profile\'s offer adds only plain and office sites, never banks, ports or "all sites"', () => {
    const s = { ...on, sites: ['a.com'], loopback: ['localhost:1'] }
    expect(removeSite(s, 'a.com').sites).toEqual([])
    expect(removeSite(s, 'localhost:1').loopback).toEqual([])
    const offer = { sites: ['b.com', 'chase.com', 'localhost:9'], office: ['10.0.0.5'], loopback: ['localhost:2'], allSites: true }
    expect(offerSites(offer)).toEqual(['b.com', '10.0.0.5'])
    const merged = mergeOffer(s, offer)
    expect(merged.sites).toEqual(['a.com', 'b.com'])
    expect(merged.office).toEqual(['10.0.0.5'])
    expect(merged.loopback).toEqual(['localhost:1'])
    expect(merged.allSites).toBe(false)
    expect(mergeOffer(s, { bad: true } as never)).toEqual(s)
  })
  test('an offer never copies a public suffix (co.uk, com.au, github.io), which would cover every site under it (E-1)', () => {
    const offer = { sites: ['com.au', 'co.uk', 'github.io', 'com.br', 'example.co.uk', 'alice.github.io'], office: [], loopback: [], allSites: false }
    expect(offerSites(offer)).toEqual(['example.co.uk', 'alice.github.io'])
    const merged = mergeOffer(on, offer)
    expect(merged.sites).toEqual(['example.co.uk', 'alice.github.io'])
    // even a suffix already in the list (an older copy) covers no bank under it
    const rules = rulesFor({ ...on, sites: ['com.au', 'co.uk'] })
    for (const h of ['commbank.com.au', 'netbank.commbank.com.au', 'barclays.co.uk', 'news.bbc.co.uk']) expect(allowed(h, rules)).toBe(false)
  })
  test('history search is its own yes, kept', () => {
    expect(parseSettings({ on: true, history: true }).history).toBe(true)
    expect(parseSettings({ on: true, history: 'yes' }).history).toBeUndefined()
  })
})

describe('this computer: per port, standalone calls only', () => {
  test('loopbackKey writes the port always', () => {
    expect(loopbackKey(new URL('http://localhost/'))).toBe('localhost:80')
    expect(loopbackKey(new URL('https://127.0.0.1/x'))).toBe('127.0.0.1:443')
    expect(loopbackKey(new URL('http://[::1]:8080/'))).toBe('[::1]:8080')
    expect(loopbackKey(new URL('http://example.com/'))).toBeNull()
  })
  test('a team call (no loopback rules) keeps the hard block; a standalone call asks per port', () => {
    expect(checkUrl('http://localhost:3000/', { sites: [], anySite: true }, []).kind).toBe('blocked')
    expect(checkUrl('http://localhost:3000/', { sites: [], anySite: true, loopback: [] }, [])).toEqual({ kind: 'need', host: 'localhost:3000', loopback: true })
    expect(checkUrl('http://localhost:3000/', { loopback: ['localhost:3000'] }, [])).toEqual({ kind: 'ok', host: 'localhost:3000' })
    expect(checkUrl('http://localhost:3001/', { loopback: ['localhost:3000'] }, []).kind).toBe('need')
  })
  test('the guard: requests to an allowed port go, others fail; a public name answering from here is still stopped', () => {
    const st = { scripted: false, host: 'localhost', rules: { loopback: ['localhost:3000'] } }
    expect(requestVerdict('http://localhost:3000/app.js', st, [])).toBe('go')
    expect(requestVerdict('ws://localhost:3000/socket', st, [])).toBe('go')
    expect(requestVerdict('http://localhost:3001/', st, [])).toBe('fail')
    expect(requestVerdict('http://localhost:3000/', { ...st, rules: {} }, [])).toBe('fail')
    expect(documentSourceVerdict('localhost:3000', '127.0.0.1', { loopback: ['localhost:3000'] })).toBeNull()
    expect(documentSourceVerdict('evil.example', '127.0.0.1', { loopback: ['localhost:3000'] })).toBe('loopback')
  })
})

describe('scripts and network bodies', () => {
  test('never on banking, payment or crypto pages', () => {
    expect(scriptRefused('https://www.chase.com/account')).toBe(true)
    expect(scriptRefused('https://example.com/')).toBe(false)
    expect(scriptRefused('not a url')).toBe(true)
  })
  test('token-like values are hidden', () => {
    const body = JSON.stringify({ access_token: 'abcdef123456', user: 'kim', refresh_token: 'zzzzzzzzzz' }) + ' Authorization: Bearer abc.def.ghijklmnop eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.sflKxwRJSMeKKF2QT4fwpMeJf36P sid=abcdef0123'
    const out = maskTokens(body)
    for (const secret of ['abcdef123456', 'zzzzzzzzzz', 'abc.def.ghijklmnop', 'sflKxwRJSMeKKF2QT4fwpMeJf36P', 'abcdef0123']) expect(out).not.toContain(secret)
    expect(out).toContain('"user":"kim"')
    // a key inside a longer word is not a secret's name
    expect(maskTokens('inside=abcdefgh')).toBe('inside=abcdefgh')
  })
})

// the owner, 12-17: the person's one Always allow at their team covers the AI apps on this computer too
// (docs/decisions/20261217-chrome-ext-one-prompt.md): read live from what the team said, never copied into the settings
describe('the team\'s one Always allow (consent)', () => {
  test('kept while the team says so, gone when it says no or the link ends; a bank still needs its own yes', async () => {
    const m = new Map<string, unknown>()
    const g = globalThis as Record<string, unknown>
    const had = g.chrome
    g.chrome = { storage: { local: {
      get: async (k: string) => (m.has(k) ? { [k]: m.get(k) } : {}),
      set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) m.set(k, v) },
      remove: async (k: string) => { m.delete(k) },
    } } }
    try {
      expect(await teamEverything()).toBe(false)
      await setTeamEverything(true)
      expect(await teamEverything()).toBe(true)
      // local.ts runs a call with allSites on then: any public site, never a bank without its own yes
      const rules = rulesFor({ ...EMPTY, allSites: true })
      expect(allowed('news.example.com', rules)).toBe(true)
      expect(allowed('www.kbstar.com', rules)).toBe(false)
      await setTeamEverything(false)
      expect(await teamEverything()).toBe(false)
    } finally { g.chrome = had }
  })
})
