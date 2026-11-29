// What of the person's browsing history the extension lets the AI see (chrome-extension/src/history-filter.ts;
// docs/decisions/20261129-browser-history-search.md): web pages only, never the team's own, account or password pages,
// banking, payment or crypto; no secret-looking part of an address.
import { describe, expect, test } from 'bun:test'
import { filterClosed, filterPages, matches, shownTitle, shownUrl } from '../../chrome-extension/src/history-filter'

const TEAM = ['team.example.com', 'trina.app']

describe('shownUrl', () => {
  test('a plain page stays as it is', () => {
    expect(shownUrl('https://www.figma.com/pricing?tab=org#plans', TEAM)).toBe('https://www.figma.com/pricing?tab=org#plans')
  })
  test('never: not a web page, the team, account and password pages, banking, payment, crypto', () => {
    for (const u of ['file:///Users/a/secret.pdf', 'chrome://settings', 'javascript:alert(1)', 'https://team.example.com/chat/1', 'https://acme.trina.app/x',
      'https://accounts.google.com/signin', 'https://github.com/settings/tokens', 'https://www.paypal.com/myaccount', 'https://online.kbstar.com/', 'https://www.mybank.com/login', 'https://upbit.com/exchange', 'not a url'])
      expect([u, shownUrl(u, TEAM)]).toEqual([u, null])
  })
  test('secret-looking query values become …; user name and password go; a fragment with a value goes', () => {
    expect(shownUrl('https://a:b@example.com/reset?token=abc&page=2', TEAM)).toBe('https://example.com/reset?token=…&page=2')
    expect(shownUrl('https://example.com/cb?code=4/0AY0e-g7xyz&state=s1', TEAM)).toBe('https://example.com/cb?code=…&state=…')
    expect(shownUrl('https://example.com/doc?id=1f8e9a7b6c5d4e3f2a1b0c9d8e7f6a5b', TEAM)).toBe('https://example.com/doc?id=…')
    expect(shownUrl('https://example.com/app#access_token=xyz&expires=3600', TEAM)).toBe('https://example.com/app')
    expect(shownUrl('https://example.com/search?q=%EA%B2%AC%EC%A0%81%EC%84%9C', TEAM)).toBe('https://example.com/search?q=%EA%B2%AC%EC%A0%81%EC%84%9C')
  })
  test('a secret-looking path part or fragment is hidden too; office-network addresses never show', () => {
    expect(shownUrl('https://example.com/reset/9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c/confirm', TEAM)).toBe('https://example.com/reset/…/confirm')
    expect(shownUrl('https://mega.nz/file/AbC123#Q2x8h3Kd9sLm2Pq7Rt4Vw6Yz1Ab3Cd5', TEAM)).toBe('https://mega.nz/file/AbC123')
    expect(shownUrl('https://example.com/docs/getting-started#install', TEAM)).toBe('https://example.com/docs/getting-started#install')
    for (const u of ['http://192.168.0.10/admin', 'http://intranet.local/wiki']) expect(shownUrl(u, TEAM)).toBeNull()
  })
})

describe('titles and words', () => {
  test('a title is one plain line', () => {
    expect(shownTitle('Q3 견적\n <b>Draft</b>\u0007')).toBe('Q3 견적 <b>Draft</b>')
    expect(shownTitle(undefined)).toBe('')
    expect(shownTitle('x'.repeat(400)).length).toBe(300)
  })
  test('every word in the title or the address, any case; Korean in an encoded address too', () => {
    expect(matches('figma PRICING', 'Plans | Figma', 'https://figma.com/pricing')).toBe(true)
    expect(matches('figma slack', 'Plans | Figma', 'https://figma.com/pricing')).toBe(false)
    expect(matches('견적서', 'Search', 'https://example.com/search?q=%EA%B2%AC%EC%A0%81%EC%84%9C')).toBe(true)
    expect(matches('', 'x', 'https://x.com')).toBe(true)
  })
})

describe('filterPages / filterClosed', () => {
  test('newest first, one row per address, at most max, the left-out ones counted', () => {
    const r = filterPages([
      { url: 'https://a.com/1', title: 'A1', lastVisitTime: 1000, visitCount: 3 },
      { url: 'https://www.paypal.com/x', title: 'Pay', lastVisitTime: 5000 },
      { url: 'https://a.com/2', title: 'A2', lastVisitTime: 3000, visitCount: 1 },
      { url: 'https://a.com/2', title: 'A2 again', lastVisitTime: 2000 },
      { url: 'https://a.com/3', title: 'A3', lastVisitTime: 2500 },
      { url: 'chrome://history', title: 'History', lastVisitTime: 9000 },
    ], TEAM, 2)
    expect(r.items.map((i) => i.title)).toEqual(['A2', 'A3'])
    expect(r.hidden).toBe(2)
  })
  test('closed tabs: in the range, matching the words, the window\'s tabs too', () => {
    const s = [
      { lastModified: 100, tab: { url: 'https://a.com/old', title: 'Old quote' } },
      { lastModified: 2000, window: { tabs: [{ url: 'https://a.com/q', title: 'Quote 견적' }, { url: 'https://b.com', title: 'Other' }, { url: 'https://team.example.com/', title: 'Team' }] } },
    ]
    const r = filterClosed([...s, { lastModified: 3000, window: { incognito: true, tabs: [{ url: 'https://secret.example/견적', title: '견적 private' }] } }, { lastModified: 3000, tab: { url: 'https://p.example/견적', title: '견적 p', incognito: true } }], '견적', 1_000_000, undefined, TEAM, 10)
    expect(r.closed).toEqual([{ title: 'Quote 견적', url: 'https://a.com/q', closedAt: 2_000_000 }])
    expect(r.hidden).toBe(1)
  })
})
