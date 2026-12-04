// IANA time zones for the team's time zone (Admin > Settings, the setup page). The browser's own list when it has one
// (Intl.supportedValuesOf), else a short list of the zones our customers use; the current value is always offered.
import { zoneCity, zoneCityTranslated, zoneOffset } from '@mycel/shared/schedule-zone'

const FALLBACK = ['Asia/Seoul', 'Asia/Tokyo', 'Asia/Jakarta', 'Asia/Singapore', 'Asia/Ho_Chi_Minh', 'Asia/Bangkok', 'Asia/Manila', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'UTC']

/** The browser's zone, or null when it does not say. */
export function browserTimeZone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null } catch { return null }
}

/** A zone this browser can show times in. The server's list is its own: Intl throws on a name the browser does not know. */
export function isKnownTimeZone(z: string | null | undefined): z is string {
  if (!z) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true } catch { return false }
}

/** The zones our customers use, shown first (the same list as the trina-cloud console's picker, src/shared/timezones.ts). */
export const COMMON_ZONES = ['Asia/Seoul', 'Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'Asia/Tokyo', 'Asia/Singapore', 'Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Manila', 'Asia/Kuala_Lumpur', 'Asia/Taipei', 'Asia/Hong_Kong', 'Australia/Sydney', 'Europe/London', 'America/Los_Angeles', 'America/New_York', 'UTC']

/** "Seoul (UTC+9)" / "서울 (UTC+9)" instead of the raw IANA id "Asia/Seoul" (the value stays the IANA id), in the page
 *  language. A zone with no city name of its own in that language (outside the common list) leads with the language's
 *  own name of the zone and keeps the IANA city after it: "중부유럽 시간 · Paris (UTC+1)" (QA 12-03: 400 bare English
 *  cities in the Korean list). Intl's zone name alone is shared by many cities ("중부유럽 시간" is Paris, Berlin and Rome
 *  alike), so the city stays. */
export function zoneLabel(z: string, locale = 'en', at = new Date()): string {
  if (z === 'UTC' || z === 'Etc/UTC') return 'UTC'
  const lang = locale.slice(0, 2)
  let off = ''
  try { off = new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: 'shortOffset' }).formatToParts(at).find((x) => x.type === 'timeZoneName')?.value ?? '' } catch { return z }
  const city = zoneCity(z, lang)
  const offset = `(${off === 'GMT' ? 'UTC+0' : off.replace(/^GMT/, 'UTC') || 'UTC+0'})`
  if (zoneCityTranslated(z, lang)) return `${city} ${offset}`
  let name = ''
  try { name = new Intl.DateTimeFormat(locale, { timeZone: z, timeZoneName: 'longGeneric' }).formatToParts(at).find((x) => x.type === 'timeZoneName')?.value ?? '' } catch { /* the city alone */ }
  const lead = zoneLead(name, z, lang)
  return lead ? `${lead} · ${city} ${offset}` : `${city} ${offset}`
}

/** The part of the world of a zone's IANA area, in the languages that do not write in Latin letters (in the others the
 *  IANA city already reads as a name) */
const AREA: Record<string, Record<string, string>> = {
  ko: { America: '아메리카', Antarctica: '남극', Arctic: '북극', Asia: '아시아', Atlantic: '대서양', Australia: '오스트레일리아', Europe: '유럽', Africa: '아프리카', Indian: '인도양', Pacific: '태평양' },
  ja: { America: 'アメリカ大陸', Antarctica: '南極', Arctic: '北極', Asia: 'アジア', Atlantic: '大西洋', Australia: 'オーストラリア', Europe: 'ヨーロッパ', Africa: 'アフリカ', Indian: 'インド洋', Pacific: '太平洋' },
  zh: { America: '美洲', Antarctica: '南极洲', Arctic: '北极', Asia: '亚洲', Atlantic: '大西洋', Australia: '澳大利亚', Europe: '欧洲', Africa: '非洲', Indian: '印度洋', Pacific: '太平洋' },
}

/** What leads a zone's label before its IANA city: Intl's name of the zone in the page language. When Intl has none
 *  ("GMT-03:00"), or for Korean, Japanese and Chinese one still in Latin letters (Chrome's "Godthab 시간"), the zone's
 *  part of the world in that language instead, so no label of the list starts in another script (QA 12-04 gap-tzlist:
 *  Palmer, Punta Arenas, Godthab, Scoresbysund, Troll, Urumqi, Bougainville). '' : nothing before the city (English,
 *  Spanish, Indonesian without a name). */
export function zoneLead(intlName: string, zone: string, lang: string): string {
  const area = AREA[lang]
  const ok = !!intlName && !/^(GMT|UTC)/.test(intlName) && !(area && /[A-Za-z]/.test(intlName))
  if (ok) return intlName
  return area?.[zone.split('/')[0] ?? ''] ?? ''
}

/** The label inside a sentence that already puts the zone in brackets ("팀 시간대({tz}) 기준"): "서울, UTC+9", not
 *  "서울 (UTC+9)" in brackets again. */
export const zoneLabelInline = (z: string, locale = 'en', at = new Date()): string => zoneLabel(z, locale, at).replace(/ \((UTC[^)]*)\)$/, ', $1')

/** ICU's list still has the old names of some zones (Asia/Saigon, Asia/Calcutta, Africa/Asmera, America/Godthab,
 *  Europe/Kiev): the picker shows the current IANA name, when this browser knows it. A saved old name stays selectable
 *  (zoneGroups puts the current zone on top). */
const MODERN: Record<string, string> = {
  'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Katmandu': 'Asia/Kathmandu', 'Asia/Rangoon': 'Asia/Yangon',
  'Atlantic/Faeroe': 'Atlantic/Faroe', 'Pacific/Truk': 'Pacific/Chuuk', 'Pacific/Ponape': 'Pacific/Pohnpei', 'Pacific/Enderbury': 'Pacific/Kanton',
  'Africa/Asmera': 'Africa/Asmara', 'America/Godthab': 'America/Nuuk', 'Europe/Kiev': 'Europe/Kyiv', 'America/Coral_Harbour': 'America/Atikokan',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires', 'America/Catamarca': 'America/Argentina/Catamarca', 'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Jujuy': 'America/Argentina/Jujuy', 'America/Mendoza': 'America/Argentina/Mendoza', 'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Louisville': 'America/Kentucky/Louisville',
}
export const modernZone = (z: string): string => { const m = MODERN[z]; return m && isKnownTimeZone(m) ? m : z }

let ALL: string[] | null = null
/** Every zone a person picks from, once: the browser's list with old names replaced, without the Etc/GMT±n offsets
 *  (their sign is the reverse of what they read as; UTC stays among the common zones). */
function allZones(): string[] {
  if (ALL) return ALL
  let all: string[] = FALLBACK
  try {
    const f = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf
    if (f) all = f('timeZone')
  } catch { /* the fallback list */ }
  return ALL = [...new Set(all.map(modernZone))].filter((z) => !z.startsWith('Etc/') && isKnownTimeZone(z))
}

export interface ZoneChoice { value: string; label: string }
/** `none`: a search that no zone matches (the current zone stays in `common` so the picker can show it) */
export interface ZoneGroups { common: ZoneChoice[]; other: ZoneChoice[]; none: boolean }

// about 420 labels, each made with Intl: once per language, not on every key typed in the search
const LABELS = new Map<string, string>()
const labelOf = (z: string, locale: string) => { const k = `${locale.slice(0, 2)}|${z}`; let l = LABELS.get(k); if (!l) LABELS.set(k, l = zoneLabel(z, locale)); return l }

// the zones outside the common list, west to east by UTC offset and then by label (the zones of one offset read
// together: "중부유럽 시간 · Berlin", "중부유럽 시간 · Paris"), once per language
const OTHER = new Map<string, ZoneChoice[]>()
function otherZones(locale: string): ZoneChoice[] {
  const lang = locale.slice(0, 2)
  let list = OTHER.get(lang)
  if (list) return list
  const now = new Date()
  const collator = new Intl.Collator(locale)
  list = allZones().filter((z) => z !== 'UTC').map((z) => ({ value: z, label: labelOf(z, locale), off: zoneOffset(z, now) ?? 0 }))
    .sort((a, b) => a.off - b.off || collator.compare(a.label, b.label)).map(({ value, label }) => ({ value, label }))
  OTHER.set(lang, list)
  return list
}

const norm = (s: string) => s.toLowerCase().replace(/[\s_/]+/g, '')

/** The picker's zones in two groups: the common ones first (with the saved zone and the browser's own on top when they
 *  are not among them), then every other zone the browser knows by city (`others` false: not yet, the first paint of
 *  Team settings lists the common ones only; the ~400 labels follow when the browser is idle, TimeZoneField). `query` keeps the zones whose city, IANA name
 *  or offset has it ("seoul", "서울", "utc+9", "asia"); the current zone always stays so the picker can show it. */
export function zoneGroups(current: string | null | undefined, locale = 'en', query = '', browser: string | null = browserTimeZone(), others = true): ZoneGroups {
  const choice = (z: string): ZoneChoice => ({ value: z, label: labelOf(z, locale) })
  const top = [current, browser && modernZone(browser)].filter((z, i, a): z is string => !!z && a.indexOf(z) === i && !COMMON_ZONES.includes(z) && (isKnownTimeZone(z) || z === current))
  const common = [...top, ...COMMON_ZONES.filter(isKnownTimeZone)].map(choice)
  const shown = new Set(common.map((c) => c.value))
  const other = others ? otherZones(locale).filter((c) => !shown.has(c.value)) : []
  const q = norm(query.trim())
  if (!q) return { common, other, none: false }
  const hit = (c: ZoneChoice) => norm(`${c.label} ${c.value}`).includes(q)
  const keep = (c: ZoneChoice) => c.value === current || hit(c)
  return { common: common.filter(keep), other: other.filter(keep), none: ![...common, ...other].some(hit) }
}
