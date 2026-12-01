// QA run 3b of the browser profiles (docs/decisions/20261130-browser-relink-and-phone.md): the Connected notice names a
// profile as its Settings row does, a reloading extension does not flash "Not reachable", the AI never places the site
// card ("above"), and the Korean ask page and site card read without "을(를)" / "(으)로" for names nobody can read aloud.
// (A removed extension's leftover Preferences entry: tests/unit/e-desktop-chrome-profiles.test.ts.)
import { describe, expect, test } from 'bun:test'
import type { ChromeLink } from '@mycel/shared/api'
import { KO_PARTICLE_PATTERN } from '@mycel/shared/ko-particle'
import { CHROME_RECONNECT_GRACE_MS, holdOnline, linkedNoticeOf } from '../../web/src/lib/chromeLinkView'
import { linkedNotice } from '../../web/src/lib/chromeAppLink'
import { DICTS, format, loadLocale } from '../../web/src/i18n'
import { TEXT, tr } from '../../server/src/chat/i18n'
import { CHROME_BROWSER_RULES } from '../../server/src/chat/prompt'
import { CARD_LATER_NOTE, CARD_LATER_SAVE_NOTE } from '../../server/src/chat/tools'

const link = (id: string, online: boolean, o: Partial<ChromeLink> = {}): ChromeLink => ({
  id, label: id, email: null, browser: 'Chrome on Mac', createdAt: '2026-11-30T00:00:00Z', lastSeenAt: null, online, version: '0.8.2',
  sites: [], onlyListed: false, ...o,
})

describe('the Connected notice names the profile as its row does (A-07)', () => {
  test('the server\'s name ("Your Chrome (Brave)"), not the app\'s ("Your Chrome"); the app\'s only when the list has none', () => {
    const got = linkedNoticeOf({ label: 'Your Chrome (Brave)', browser: 'Brave on Mac' }, { label: 'Your Chrome', browser: 'Brave on Mac' })
    expect(got).toEqual({ label: 'Your Chrome (Brave)', browser: 'Brave on Mac' })
    expect(linkedNotice(got.label, got.browser)).toEqual({ browser: 'Brave on Mac' })
    expect(linkedNoticeOf({ label: '', browser: null }, { label: 'Your Chrome', browser: 'Edge on Mac' })).toEqual({ label: 'Your Chrome', browser: 'Edge on Mac' })
    // a name the person gave is what the row shows
    expect(linkedNoticeOf({ label: 'Home Chrome', browser: 'Chrome on Mac' }, { label: 'Your Chrome' }).label).toBe('Home Chrome')
  })
})

describe('a reconnecting profile keeps reading Connected for a few seconds (run 3b note 1)', () => {
  test('online -> offline for less than the grace: Connected; longer: Not reachable; back: Connected; never shown online: as read', () => {
    const since = new Map<string, number>()
    const t0 = 1_000_000
    let shown = holdOnline(undefined, [link('a', true), link('b', false)], since, t0)
    expect(shown.map((l) => l.online)).toEqual([true, false])
    // the extension reloads: a read in between sees it offline
    shown = holdOnline(shown, [link('a', false), link('b', false)], since, t0 + 1000)
    expect(shown.map((l) => l.online)).toEqual([true, false])
    // it came back by the next read
    shown = holdOnline(shown, [link('a', true), link('b', false)], since, t0 + 3000)
    expect(shown.map((l) => l.online)).toEqual([true, false])
    expect(since.size).toBe(0)
    // it stays away: Connected at its first offline read, Not reachable once the grace is over
    shown = holdOnline(shown, [link('a', false), link('b', false)], since, t0 + 10_000)
    expect(shown[0]!.online).toBe(true)
    shown = holdOnline(shown, [link('a', false), link('b', false)], since, t0 + 10_000 + CHROME_RECONNECT_GRACE_MS - 1)
    expect(shown[0]!.online).toBe(true)
    shown = holdOnline(shown, [link('a', false), link('b', false)], since, t0 + 10_000 + CHROME_RECONNECT_GRACE_MS)
    expect(shown[0]!.online).toBe(false)
    // and keeps reading so (it is not shown online again, so it is not held again)
    shown = holdOnline(shown, [link('a', false)], since, t0 + 60_000)
    expect(shown.map((l) => l.online)).toEqual([false])
    expect([...since.keys()]).toEqual(['a'])
    // a link that is gone from the list is forgotten
    holdOnline(shown, [], since, t0 + 61_000)
    expect(since.size).toBe(0)
  })
})

describe('the AI never says where the card is (run 3b note 3)', () => {
  test('a waiting card\'s note and the browser rules say "the card in this chat", never above or below', () => {
    for (const note of [CARD_LATER_NOTE, CARD_LATER_SAVE_NOTE]) {
      expect(note).toContain('the card that is now open for them in this chat')
      expect(note).toContain('never by where it shows')
      // (owner 2026-11-30: an English line above the card in a Korean chat)
      expect(note).toContain("one short line, in the language of the user's own messages")
    }
    expect(CHROME_BROWSER_RULES).toContain('"on the card in this chat", never "above" or "below"')
  })
})

describe('Korean ask page and site card: no particle that hangs on a name (B-08)', () => {
  const MARK_AFTER = new RegExp(`\\}['"’”」』)\\]]?(${KO_PARTICLE_PATTERN})`)
  const BARE_AFTER_HOST = /\{(host|site|name|profile)\}['"]?(을|를|이|가|은|는|으로|로)(?![가-힣])/

  test('web: /browser-ask and the site cards read naturally for any site and app name', async () => {
    await loadLocale('ko')
    const ko = DICTS.ko as Record<string, string>
    const keys = Object.keys(ko).filter((k) => k.startsWith('browserAsk.') || k === 'ask.siteBody' || k === 'ask.chromeSiteTitle' || k === 'ask.chromeAlways')
    expect(keys.length).toBeGreaterThan(10)
    for (const k of keys) {
      expect([k, MARK_AFTER.test(ko[k]!)]).toEqual([k, false])
      expect([k, BARE_AFTER_HOST.test(ko[k]!)]).toEqual([k, false])
    }
    expect(format(ko['browserAsk.refused']!, { profile: 'Home Chrome', host: 'iana.org', name: 'qa-3b' }, 'ko')).toBe("'Home Chrome'에서 iana.org 사이트를 열지 않았어요. 이제 qa-3b 앱으로 돌아가도 돼요.")
    expect(format(ko['browserAsk.done']!, { name: 'qa-3b' }, 'ko')).toBe('완료했어요. 이제 qa-3b 앱으로 돌아가면 돼요.')
  })

  test('server: the chat\'s site cards', () => {
    for (const k of ['chromeSite', 'browserSite'] as const) {
      expect([k, MARK_AFTER.test(TEXT[k].ko)]).toEqual([k, false])
      expect([k, BARE_AFTER_HOST.test(TEXT[k].ko)]).toEqual([k, false])
    }
    expect(tr('chromeSite', 'ko', { profile: 'Home Chrome', host: 'iana.org' })).toBe("AI가 내 브라우저 프로필 'Home Chrome'에서 iana.org 사이트를 써도 될까요?")
  })
})
