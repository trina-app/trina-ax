// A scheduled task's time in the zone of the person who reads it (audit 2026-12-02 A3). Tasks run in the team's time
// zone (server chat/schedules.ts), and the AI says times in the person's own zone (server chat/prompt.ts timeLine), so
// a person in Jakarta on a Seoul team asked for "every Monday at 9" and then read 9:00 in the answer and 11:00 on the
// card and the Scheduled page. Every place that shows a task's time (the card, the Scheduled pages, the AI's tool
// result) reads it through here: the time in the reader's zone, and the team's time only as a small note when the two
// zones differ. One function for server and web, so no surface can drift again.

/** The minutes `zone` is ahead of UTC at `at` (Seoul: 540), or null for a zone this runtime does not know. */
export function zoneOffset(zone: string, at: Date): number | null {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(at).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]))
    const wall = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!)
    return Math.round((wall - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000)
  } catch { return null }
}

/** The fields of a task's timing that hold a wall-clock time (web Schedule, server TimingSource and Timing alike). */
export interface ZonedTiming {
  repeat: string
  time?: string | null
  weekday?: number | null
  weekdays?: readonly number[] | null
  day?: number | 'last' | null
  date?: string | null
  cron?: string | null
}

/** A timing moved to another zone: the same fields, with `time` (and the days, when the time crosses midnight) as the
 * reader's clock shows them. `shifted`: the reader's clock differs from the team's (a note with the team time is due).
 * `exact`: false when the move could not be said in the same kind of schedule (a cron pattern; a shifted monthly
 * date that crosses a month boundary or changes which months have a run). Keep the team's timing and name its
 * zone instead. */
export interface InZone<T> { timing: T; shifted: boolean; exact: boolean; teamTime: string }

const pad = (n: number) => String(n).padStart(2, '0')
const addDays = (date: string, n: number) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return date
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]! + n))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/**
 * `t` (in `teamZone`) as a reader in `viewerZone` reads it. `at`: the instant the offsets are taken at — the task's
 * next run when there is one (so a daylight-saving change between now and then is right for the run people look at),
 * else now. An unknown zone, or no reader zone, leaves the timing as it is.
 */
export function timingInZone<T extends ZonedTiming>(t: T, teamZone: string, viewerZone: string | null | undefined, at: Date = new Date()): InZone<T> {
  const teamTime = t.time ?? '00:00'
  const same: InZone<T> = { timing: t, shifted: false, exact: true, teamTime }
  if (!viewerZone || viewerZone === teamZone) return same
  const a = zoneOffset(teamZone, at)
  const b = zoneOffset(viewerZone, at)
  if (a === null || b === null || a === b) return same
  if (t.repeat === 'cron') return { timing: t, shifted: true, exact: false, teamTime }
  const m = /^(\d{1,2}):(\d{2})$/.exec(teamTime)
  if (!m) return same
  const total = +m[1]! * 60 + +m[2]! + (b - a)
  const dayShift = Math.floor(total / 1440)
  const minutes = ((total % 1440) + 1440) % 1440
  const time = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
  const next: T = { ...t, time }
  if (dayShift !== 0) {
    if (t.repeat === 'daily') { /* every day stays every day */ }
    else if (t.repeat === 'weekdays') {
      // Mon–Fri at the team's time is Sun–Thu or Tue–Sat for the reader: said as those days of the week
      Object.assign(next, { repeat: 'weekly', weekdays: [1, 2, 3, 4, 5].map((d) => (d + dayShift + 7) % 7).sort((x, y) => x - y), weekday: null })
    } else if (t.repeat === 'weekly') {
      const days = t.weekdays?.length ? t.weekdays : t.weekday === null || t.weekday === undefined ? [] : [t.weekday]
      const moved = days.map((d) => (d + dayShift + 7) % 7).sort((x, y) => x - y)
      Object.assign(next, { weekdays: moved, weekday: moved.length === 1 ? moved[0] : null })
    } else if (t.repeat === 'once' || t.repeat === 'interval') {
      if (t.date) Object.assign(next, { date: addDays(t.date, dayShift) })
    } else if (t.repeat === 'monthly') {
      // Both days must exist every month. Moving the 29th to the 28th would imply a run every February.
      const day = typeof t.day === 'number' && t.day <= 28 ? t.day + dayShift : null
      if (day === null || day < 1 || day > 28) return { timing: t, shifted: true, exact: false, teamTime }
      Object.assign(next, { day })
    } else return { timing: t, shifted: true, exact: false, teamTime }
  }
  return { timing: next, shifted: true, exact: true, teamTime }
}

/** The city of each common zone (web/src/lib/time-zones.ts COMMON_ZONES: every one, in every language listed) in the app
 * languages (Intl has no city names: its zone names are shared by many cities,
 * "Indochina Time" is Bangkok and Ho Chi Minh alike); English and any other zone use the IANA city. */
const CITY: Record<string, Record<string, string>> = {
  ko: { 'Asia/Seoul': '서울', 'Asia/Jakarta': '자카르타', 'Asia/Makassar': '마카사르', 'Asia/Jayapura': '자야푸라', 'Asia/Tokyo': '도쿄', 'Asia/Singapore': '싱가포르', 'Asia/Bangkok': '방콕', 'Asia/Ho_Chi_Minh': '호찌민', 'Asia/Manila': '마닐라', 'Asia/Kuala_Lumpur': '쿠알라룸푸르', 'Asia/Taipei': '타이베이', 'Asia/Hong_Kong': '홍콩', 'Australia/Sydney': '시드니', 'Europe/London': '런던', 'America/Los_Angeles': '로스앤젤레스', 'America/New_York': '뉴욕' },
  ja: { 'Asia/Seoul': 'ソウル', 'Asia/Jakarta': 'ジャカルタ', 'Asia/Makassar': 'マカッサル', 'Asia/Jayapura': 'ジャヤプラ', 'Asia/Tokyo': '東京', 'Asia/Singapore': 'シンガポール', 'Asia/Bangkok': 'バンコク', 'Asia/Ho_Chi_Minh': 'ホーチミン', 'Asia/Manila': 'マニラ', 'Asia/Kuala_Lumpur': 'クアラルンプール', 'Asia/Taipei': '台北', 'Asia/Hong_Kong': '香港', 'Australia/Sydney': 'シドニー', 'Europe/London': 'ロンドン', 'America/Los_Angeles': 'ロサンゼルス', 'America/New_York': 'ニューヨーク' },
  zh: { 'Asia/Seoul': '首尔', 'Asia/Jakarta': '雅加达', 'Asia/Makassar': '望加锡', 'Asia/Jayapura': '查亚普拉', 'Asia/Tokyo': '东京', 'Asia/Singapore': '新加坡', 'Asia/Bangkok': '曼谷', 'Asia/Ho_Chi_Minh': '胡志明市', 'Asia/Manila': '马尼拉', 'Asia/Kuala_Lumpur': '吉隆坡', 'Asia/Taipei': '台北', 'Asia/Hong_Kong': '香港', 'Australia/Sydney': '悉尼', 'Europe/London': '伦敦', 'America/Los_Angeles': '洛杉矶', 'America/New_York': '纽约' },
  es: { 'Asia/Seoul': 'Seúl', 'Asia/Jakarta': 'Yakarta', 'Asia/Makassar': 'Makassar', 'Asia/Jayapura': 'Jayapura', 'Asia/Tokyo': 'Tokio', 'Asia/Singapore': 'Singapur', 'Asia/Bangkok': 'Bangkok', 'Asia/Ho_Chi_Minh': 'Ho Chi Minh', 'Asia/Manila': 'Manila', 'Asia/Kuala_Lumpur': 'Kuala Lumpur', 'Asia/Taipei': 'Taipéi', 'Asia/Hong_Kong': 'Hong Kong', 'Australia/Sydney': 'Sídney', 'Europe/London': 'Londres', 'America/Los_Angeles': 'Los Ángeles', 'America/New_York': 'Nueva York' },
  id: { 'Asia/Seoul': 'Seoul', 'Asia/Jakarta': 'Jakarta', 'Asia/Makassar': 'Makassar', 'Asia/Jayapura': 'Jayapura', 'Asia/Tokyo': 'Tokyo', 'Asia/Singapore': 'Singapura', 'Asia/Bangkok': 'Bangkok', 'Asia/Ho_Chi_Minh': 'Ho Chi Minh', 'Asia/Manila': 'Manila', 'Asia/Kuala_Lumpur': 'Kuala Lumpur', 'Asia/Taipei': 'Taipei', 'Asia/Hong_Kong': 'Hong Kong', 'Australia/Sydney': 'Sydney', 'Europe/London': 'London', 'America/Los_Angeles': 'Los Angeles', 'America/New_York': 'New York' },
}

/** A zone's city in the reader's language ("Asia/Seoul" → "서울", "Seoul"); "UTC" as it is. */
export function zoneCity(zone: string, locale = 'en'): string {
  if (zone === 'UTC' || zone === 'Etc/UTC') return 'UTC'
  return CITY[locale.slice(0, 2)]?.[zone] ?? (zone.split('/').pop() ?? zone).replace(/_/g, ' ')
}

/** Whether `zone` has its own city name in `locale` (the common zones; English always reads the IANA city as it is). */
export function zoneCityTranslated(zone: string, locale = 'en'): boolean {
  const lang = locale.slice(0, 2)
  return lang === 'en' || zone === 'UTC' || zone === 'Etc/UTC' || !!CITY[lang]?.[zone]
}

/** "11:00 Seoul time" in the six app languages: the note beside a task's time when the team's zone is not the reader's. */
const NOTE: Record<string, string> = {
  en: '{time} {city} time', ko: '{city} 시간 {time}', ja: '{city}時間 {time}', zh: '{city}时间 {time}', es: '{time}, hora de {city}', id: '{time} waktu {city}',
}
/** "Seoul time" alone: a schedule that could not be moved to the reader's clock (a cron pattern) says its zone. */
const ZONE_ONLY: Record<string, string> = {
  en: '{city} time', ko: '{city} 시간', ja: '{city}時間', zh: '{city}时间', es: 'hora de {city}', id: 'waktu {city}',
}

/** The small note after a task's time for a reader whose zone differs from the team's (empty when it does not):
 * "11:00 Seoul time", or "Seoul time" for a timing said as the team has it. */
export function teamTimeNote(z: InZone<ZonedTiming>, teamZone: string, locale = 'en'): string {
  if (!z.shifted) return ''
  const lang = locale.slice(0, 2)
  const city = zoneCity(teamZone, lang)
  const fill = (s: string) => s.replace('{city}', city).replace('{time}', z.teamTime)
  return z.exact ? fill(NOTE[lang] ?? NOTE.en!) : fill(ZONE_ONLY[lang] ?? ZONE_ONLY.en!)
}

/** "Seoul time" alone, for a time said on the team's clock whoever reads it (an edit form's card: the form edits the
 * team's clock, so its card names that zone instead of guessing the reader's). */
export function zoneOnlyNote(teamZone: string, locale = 'en'): string {
  const lang = locale.slice(0, 2)
  return (ZONE_ONLY[lang] ?? ZONE_ONLY.en!).replace('{city}', zoneCity(teamZone, lang))
}
