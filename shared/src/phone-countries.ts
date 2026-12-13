// Countries and their calling codes, for the text-message number of the admin step-up (web
// components/stepup/Sms.tsx picks a country, server/src/auth/sms.ts checks the number against it;
// docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 6). Which countries can get a text is the hosting
// service's list (`available.countries`, ISO 3166-1 alpha-2), never this table: this one only turns a country into its
// calling code and back. Several countries share a code (+1, +7, +44 ...): the person's pick says which one.
// The phone-check page on the hosting service shows the frame and Google sends the text; nothing here is sent anywhere.

/** ISO 3166-1 alpha-2 → ITU calling code (digits, no +). Regions with their own ISO code only. */
const TABLE = 'AC247 AD376 AE971 AF93 AG1 AI1 AL355 AM374 AO244 AR54 AS1 AT43 AU61 AW297 AX358 AZ994 ' +
  'BA387 BB1 BD880 BE32 BF226 BG359 BH973 BI257 BJ229 BL590 BM1 BN673 BO591 BQ599 BR55 BS1 BT975 BW267 BY375 BZ501 ' +
  'CA1 CC61 CD243 CF236 CG242 CH41 CI225 CK682 CL56 CM237 CN86 CO57 CR506 CU53 CV238 CW599 CX61 CY357 CZ420 ' +
  'DE49 DJ253 DK45 DM1 DO1 DZ213 EC593 EE372 EG20 EH212 ER291 ES34 ET251 FI358 FJ679 FK500 FM691 FO298 FR33 ' +
  'GA241 GB44 GD1 GE995 GF594 GG44 GH233 GI350 GL299 GM220 GN224 GP590 GQ240 GR30 GT502 GU1 GW245 GY592 ' +
  'HK852 HN504 HR385 HT509 HU36 ID62 IE353 IL972 IM44 IN91 IO246 IQ964 IR98 IS354 IT39 JE44 JM1 JO962 JP81 ' +
  'KE254 KG996 KH855 KI686 KM269 KN1 KP850 KR82 KW965 KY1 KZ7 LA856 LB961 LC1 LI423 LK94 LR231 LS266 LT370 LU352 LV371 LY218 ' +
  'MA212 MC377 MD373 ME382 MF590 MG261 MH692 MK389 ML223 MM95 MN976 MO853 MP1 MQ596 MR222 MS1 MT356 MU230 MV960 MW265 MX52 MY60 MZ258 ' +
  'NA264 NC687 NE227 NF672 NG234 NI505 NL31 NO47 NP977 NR674 NU683 NZ64 OM968 ' +
  'PA507 PE51 PF689 PG675 PH63 PK92 PL48 PM508 PR1 PS970 PT351 PW680 PY595 QA974 RE262 RO40 RS381 RU7 RW250 ' +
  'SA966 SB677 SC248 SD249 SE46 SG65 SH290 SI386 SJ47 SK421 SL232 SM378 SN221 SO252 SR597 SS211 ST239 SV503 SX1 SY963 SZ268 ' +
  'TC1 TD235 TG228 TH66 TA290 TJ992 TK690 TL670 TM993 TN216 TO676 TR90 TT1 TV688 TW886 TZ255 UA380 UG256 US1 UY598 UZ998 ' +
  'VA39 VC1 VE58 VG1 VI1 VN84 VU678 WF681 WS685 XK383 YE967 YT262 ZA27 ZM260 ZW263'

export const PHONE_COUNTRY_CODES: Readonly<Record<string, string>> = Object.freeze(Object.fromEntries(
  TABLE.split(' ').map((e) => [e.slice(0, 2), e.slice(2)] as const),
))

/** the calling code of a country ("82" for KR), or null when the table has none */
export const callingCodeOf = (country: string): string | null => PHONE_COUNTRY_CODES[country] ?? null

/** countries whose numbers keep the leading 0 after the calling code (Italy and its neighbours): elsewhere a national
 * number's first 0 is the trunk prefix, dropped in international form (010 1234 5678 → +82 10 1234 5678) */
const KEEPS_ZERO = new Set(['IT', 'SM', 'VA'])

/**
 * A number as typed, for the picked country, in E.164 (`+<code><number>`), or null when it cannot be one:
 * - with a leading `+` (or `00`): taken as it is, and it must start with the country's calling code;
 * - else a national number: its trunk 0 dropped (not in Italy), the calling code put in front.
 * Spaces, dashes, dots and brackets are ignored. Whether the number exists or can get a text is Google's and the
 * hosting service's call, not this one's.
 */
export function phoneE164(raw: string, country: string): string | null {
  const code = callingCodeOf(country)
  if (!code) return null
  let s = raw.replace(/[\s().\- ]/g, '')
  if (s.startsWith('00')) s = '+' + s.slice(2)
  let e164: string
  if (s.startsWith('+')) {
    if (!s.startsWith('+' + code)) return null
    e164 = s
    // "+82 010 ...": the trunk 0 after the calling code is dropped too
    if (!KEEPS_ZERO.has(country) && e164.startsWith(`+${code}0`)) e164 = `+${code}` + e164.slice(code.length + 2)
  } else {
    if (!/^\d+$/.test(s)) return null
    const national = !KEEPS_ZERO.has(country) && s.startsWith('0') ? s.slice(1) : s
    e164 = `+${code}${national}`
  }
  return /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : null
}

/** The one country a number's calling code names, or null when none or several share it (+1, +7, +44 ...: the
 * person's pick decides). */
export function onlyCountryOf(e164: string): string | null {
  const digits = e164.replace(/^\+/, '')
  let best: string[] = []
  let bestLen = 0
  for (const [c, code] of Object.entries(PHONE_COUNTRY_CODES)) {
    if (!digits.startsWith(code) || code.length < bestLen) continue
    if (code.length > bestLen) { best = []; bestLen = code.length }
    best.push(c)
  }
  return best.length === 1 ? best[0]! : null
}
