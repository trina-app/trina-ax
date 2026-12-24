// The team time zone picker's words (lib/time-zones.ts): city and offset, common zones first, a search, the IANA value kept.
import { describe, expect, test } from 'bun:test'
import { COMMON_ZONES, zoneGroups, zoneLabel, zoneLabelInline, zoneLead } from '../../src/lib/time-zones'

const at = new Date('2026-11-14T00:00:00Z')

test('a label is the city and the UTC offset in the page language, not the IANA name', () => {
  expect(zoneLabel('Asia/Seoul', 'en', at)).toBe('Seoul (UTC+9)')
  expect(zoneLabel('Asia/Seoul', 'ko', at)).toBe('서울 (UTC+9)')
  expect(zoneLabel('Asia/Tokyo', 'ja', at)).toBe('東京 (UTC+9)')
  expect(zoneLabel('America/New_York', 'es', at)).toBe('Nueva York (UTC-5)')
  expect(zoneLabel('Asia/Singapore', 'id', at)).toBe('Singapura (UTC+8)')
  expect(zoneLabel('America/Argentina/Buenos_Aires', 'en', at)).toBe('Buenos Aires (UTC-3)')
  // a zone with no city name of its own in the page language leads with the language's name of the zone (QA 12-03: 400
  // bare English cities in the Korean list) and keeps the IANA city, so Paris and Berlin never read the same
  expect(zoneLabel('Europe/Paris', 'ko', at)).toBe('중부유럽 시간 · Paris (UTC+1)')
  expect(zoneLabel('Europe/Berlin', 'ko', at)).toBe('중부유럽 시간 · Berlin (UTC+1)')
  expect(zoneLabel('Europe/Paris', 'en', at)).toBe('Paris (UTC+1)')
  expect(zoneLabel('Africa/Abidjan', 'en', at)).toBe('Abidjan (UTC+0)')
  expect(zoneLabel('UTC')).toBe('UTC')
  expect(zoneLabel('Not/AZone')).toBe('Not/AZone')
})

test('the common zones come first, every other zone after, none twice', () => {
  const g = zoneGroups('Asia/Seoul', 'en', '', null)
  expect(g.common.map((c) => c.value)).toEqual(COMMON_ZONES)
  expect(g.other.length).toBeGreaterThan(100)
  const all = [...g.common, ...g.other].map((c) => c.value)
  expect(new Set(all).size).toBe(all.length)
  expect(g.other.some((c) => c.value === 'Africa/Abidjan' && c.label === 'Abidjan (UTC+0)')).toBe(true)
})

test('a saved or browser zone outside the common list is on top; the value stays the IANA name', () => {
  const g = zoneGroups('Asia/Kolkata', 'en', '', 'Europe/Paris')
  expect(g.common.slice(0, 2).map((c) => c.value)).toEqual(['Asia/Kolkata', 'Europe/Paris'])
  expect(g.other.some((c) => c.value === 'Asia/Kolkata' || c.value === 'Europe/Paris')).toBe(false)
  expect(zoneGroups('Moon/Base', 'en', '', null).common[0]).toEqual({ value: 'Moon/Base', label: 'Moon/Base' })
})

test('the search matches the city in the page language, the IANA name and the offset; the current zone stays', () => {
  const values = (q: string, locale = 'en', cur = 'Asia/Seoul') => { const g = zoneGroups(cur, locale, q, null); return [...g.common, ...g.other].map((c) => c.value) }
  expect(values('los angeles')).toContain('America/Los_Angeles')
  expect(values('Ho Chi')).toContain('Asia/Ho_Chi_Minh')
  expect(values('서울', 'ko')).toContain('Asia/Seoul')
  expect(values('asia/kol')).toContain('Asia/Kolkata')
  expect(values('utc+5:30')).toContain('Asia/Kolkata')
  expect(values('zzzz')).toEqual(['Asia/Seoul'])
  expect(zoneGroups('Asia/Seoul', 'en', 'zzzz', null).none).toBe(true)
  expect(zoneGroups('Asia/Seoul', 'en', 'seoul', null).none).toBe(false)
  expect(zoneGroups('Asia/Seoul', 'en', '', null).none).toBe(false)
})

test('every zone in a non-English list starts in that language, not with a bare English city (QA 12-03 gap-tzlist)', () => {
  for (const locale of ['ko', 'ja', 'zh']) {
    const g = zoneGroups('Asia/Seoul', locale, '', null)
    const latin = [...g.common, ...g.other].filter((c) => c.value !== 'UTC' && /^[A-Za-z]/.test(c.label))
    expect(latin.map((c) => c.label), locale).toEqual([])
  }
})

test('old zone names (Asmera, Godthab, Kiev, Calcutta) and the Etc/GMT offsets are not listed; a saved old name stays', () => {
  const values = [...zoneGroups('Asia/Seoul', 'en', '', null).other].map((c) => c.value)
  for (const old of ['Africa/Asmera', 'America/Godthab', 'Europe/Kiev', 'Asia/Calcutta', 'Asia/Saigon', 'America/Buenos_Aires', 'Etc/GMT+5'])
    expect(values).not.toContain(old)
  expect(values).toContain('Africa/Asmara')
  expect(values).toContain('Europe/Kyiv')
  const saved = zoneGroups('Asia/Calcutta', 'en', '', null)
  expect(saved.common[0]!.value).toBe('Asia/Calcutta')
})

test('the other zones run west to east by UTC offset', () => {
  const offs = zoneGroups('Asia/Seoul', 'en', '', null).other.map((c) => /\(UTC([+-]\d+)(?::(\d+))?\)/.exec(c.label)).map((m) => (m ? Number(m[1]) * 60 + Math.sign(Number(m[1]) || 1) * Number(m[2] ?? 0) : 0))
  expect(offs).toEqual([...offs].sort((a, b) => a - b))
})

test('inside a sentence that brackets the zone, the label has no second bracket ("팀 시간대(서울, UTC+9)")', () => {
  expect(zoneLabelInline('Asia/Seoul', 'ko', at)).toBe('서울, UTC+9')
  expect(zoneLabelInline('Europe/Paris', 'ko', at)).toBe('중부유럽 시간 · Paris, UTC+1')
  expect(zoneLabelInline('UTC', 'en', at)).toBe('UTC')
})

// QA 12-04 gap-tzlist: 8 labels of the Korean list still started in Latin letters, where Chrome's Intl has no Korean
// name for the zone ("GMT-03:00") or one still in Latin letters ("Godthab 시간"): the zone's part of the world leads
describe('zoneLead: no label starts in another script', () => {
  test('no name, or a Latin one, in Korean, Japanese, Chinese: the part of the world', () => {
    expect(zoneLead('GMT-03:00', 'America/Punta_Arenas', 'ko')).toBe('아메리카')
    expect(zoneLead('GMT-03:00', 'Antarctica/Palmer', 'ko')).toBe('남극')
    expect(zoneLead('Godthab 시간', 'America/Nuuk', 'ko')).toBe('아메리카')
    expect(zoneLead('', 'Asia/Urumqi', 'ja')).toBe('アジア')
    expect(zoneLead('GMT+11:00', 'Pacific/Bougainville', 'zh')).toBe('太平洋')
  })
  test('a real name stays; English, Spanish, Indonesian lead with nothing when Intl has no name', () => {
    expect(zoneLead('중부유럽 시간', 'Europe/Paris', 'ko')).toBe('중부유럽 시간')
    expect(zoneLead('Central European Time', 'Europe/Paris', 'en')).toBe('Central European Time')
    expect(zoneLead('GMT-03:00', 'America/Punta_Arenas', 'en')).toBe('')
    expect(zoneLead('GMT-03:00', 'America/Punta_Arenas', 'es')).toBe('')
  })
})

test('every common zone has a city of its own in every app language: no zone name in front of it', () => {
  // "Waktu Indonesia Barat · Jakarta (UTC+7)" in an Indonesian schedule line (the id table had only three cities)
  expect(zoneLabel('Asia/Jakarta', 'id', at)).toBe('Jakarta (UTC+7)')
  expect(zoneLabel('Asia/Jakarta', 'es', at)).toBe('Yakarta (UTC+7)')
  for (const lang of ['en', 'ko', 'ja', 'zh', 'es', 'id']) for (const z of COMMON_ZONES) expect(zoneLabel(z, lang, at)).not.toContain(' · ')
})
