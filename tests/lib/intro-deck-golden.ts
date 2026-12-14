// Golden outputs of the intro deck (docs/AGENTS/plan/20261209-0941-artifacts-template-engine.md): fixed round 1 and
// round 2 decks in every theme, laid out and drawn as the HTML preview, each slide's page, the PowerPoint file (with
// and without the embedded Pretendard) and the typst source of the PDF, each reduced to a sha256. The engine refactor
// must leave every hash as it is (tests/unit/b-intro-deck-golden.test.ts). The PDF itself is typst's work on that
// source, so its bytes depend on the typst version of the machine; `pdfHashes` makes them for a before/after check by
// hand, not for the snapshot. Every company here is made up.
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import type { DeckSlide, DeckSlide2, DeckTheme, Locale } from '@mycel/shared/api'
import { pretendardDir } from '../../server/src/artifacts/engine/fonts'
import { deckHtml, slidePage } from '../../server/src/artifacts/engine/html'
import { layoutDeck, type DeckDoc, type DeckOut, type PicInfo } from '../../server/src/intro-deck/layout'
import { layoutDeck2, type DeckDoc2 } from '../../server/src/intro-deck/layout2'
import { encodePng } from '../../server/src/artifacts/engine/png'
import { buildPptx } from '../../server/src/artifacts/engine/pptx'
import { buildTypst } from '../../server/src/artifacts/engine/typst'

export const sha = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex')
/** A PNG's header and its inflated image data (the picture), so a PNG made with another zlib hashes the same; null:
 * not a PNG */
function pngPixels(b: Uint8Array): Uint8Array | null {
  if (b.length < 8 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const parts: Uint8Array[] = []
  const idat: Uint8Array[] = []
  for (let p = 8; p + 8 <= b.length;) {
    const len = v.getUint32(p)
    const type = String.fromCharCode(b[p + 4]!, b[p + 5]!, b[p + 6]!, b[p + 7]!)
    const body = b.subarray(p + 8, p + 8 + len)
    if (type === 'IDAT') idat.push(body)
    else if (type !== 'IEND') parts.push(new TextEncoder().encode(type), body)
    p += 12 + len
  }
  parts.push(zlib.inflateSync(Buffer.concat(idat)))
  return Buffer.concat(parts)
}
/** A zip's content, not its bytes: each entry's name and uncompressed bytes, in order. The deflate output differs
 * between Bun versions (Bun 1.4 vs CI's 1.3.12), so hashing the finished PPTX would fail on any other Bun (review of #1305). */
export function shaZipEntries(zip: Uint8Array): string {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let eocd = zip.length - 22
  while (eocd >= 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd--
  if (eocd < 0) throw new Error('not a zip')
  const count = v.getUint16(eocd + 10, true)
  let p = v.getUint32(eocd + 16, true)
  const h = crypto.createHash('sha256')
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad central header')
    const method = v.getUint16(p + 10, true)
    const csize = v.getUint32(p + 20, true)
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true)
    const local = v.getUint32(p + 42, true)
    const name = zip.subarray(p + 46, p + 46 + nlen)
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
    const raw = zip.subarray(start, start + csize)
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw
    h.update(name).update('\0').update(pngPixels(data) ?? data).update('\0')
    p += 46 + nlen + xlen + clen
  }
  return h.digest('hex')
}

// ── pictures: real one-colour PNGs (the PDF decodes them), their sizes what the layout reads ─────────────────────────
const IMG = 'shared/브랜드/이미지/'
const PIC_SIZES: Record<string, PicInfo & { rgba: [number, number, number, number]; clear?: number }> = {
  [IMG + 'wide.png']: { width: 192, height: 108, rgba: [40, 90, 70, 255] },
  [IMG + 'square.png']: { width: 120, height: 120, rgba: [200, 180, 150, 255] },
  [IMG + 'portrait.png']: { width: 100, height: 150, rgba: [30, 30, 40, 255] },
  [IMG + 'p1.png']: { width: 80, height: 60, rgba: [120, 140, 160, 255] },
  [IMG + 'p2.png']: { width: 80, height: 60, rgba: [160, 140, 120, 255] },
  [IMG + 'p3.png']: { width: 60, height: 80, rgba: [90, 110, 90, 255] },
  [IMG + 'cut.png']: { width: 180, height: 100, rgba: [220, 60, 40, 255], clear: 12, cutout: true },
  [IMG + 'logo.png']: { width: 160, height: 48, rgba: [20, 20, 20, 255], clear: 4 },
}
function onePng(w: number, h: number, rgba: [number, number, number, number], clear = 0): Uint8Array {
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x >= clear && y >= clear && x < w - clear && y < h - clear) data.set(rgba, (y * w + x) * 4)
  }
  return encodePng({ width: w, height: h, data })
}
const BYTES = new Map(Object.entries(PIC_SIZES).map(([src, p]) => [src, onePng(p.width, p.height, p.rgba, p.clear)]))
export const readPic = (src: string): Uint8Array | null => BYTES.get(src) ?? null
// the layout's minimum picture sizes are for real photographs: tell it the pictures are 10× what their bytes say
const PICS: Record<string, PicInfo> = Object.fromEntries(Object.entries(PIC_SIZES).map(([src, p]) => [src, { width: p.width * 10, height: p.height * 10, ...(p.cutout ? { cutout: true } : {}) }]))
const LOGO = { src: IMG + 'logo.png', width: 1600, height: 480, light: 'direct', dark: 'mono' } as const
const ACCENT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800"><circle cx="400" cy="400" r="300" fill="none" stroke="#ffffff" stroke-width="2"/></svg>'
/** what the AI accent becomes in the PowerPoint file (render.ts draws it with typst; here a fixed picture) */
const ACCENT_PNG = onePng(40, 40, [255, 255, 255, 255], 8)

// ── round 1 ──────────────────────────────────────────────────────────────────────────────────────────────────────
const KO1: DeckSlide[] = [
  { kind: 'cover', eyebrow: '회사 소개서', headline: '정밀 부품을\n*제때* 만드는 회사', sub: '반도체 장비와 의료기기 부품을 만듭니다', picture: IMG + 'wide.png', focus: 'bottom' },
  { kind: 'about', eyebrow: '회사 소개', statement: '반도체 장비와 의료기기에 들어가는 *정밀 가공 부품*을 설계하고 만듭니다', facts: [{ label: '설립', value: '2009년' }, { label: '위치', value: '경기도 안산' }, { label: '직원', value: '48명' }] },
  { kind: 'needs', eyebrow: '이런 고민', title: '부품 때문에 *일정이 밀린다면*', points: [{ head: '납기 지연', body: '부품이 늦어 조립이 멈춰요' }, { head: '들쭉날쭉한 품질', body: '같은 도면인데 결과가 달라요' }] },
  { kind: 'offer', eyebrow: '하는 일', title: '설계부터 납품까지 *한 곳에서*', sub: '도면 한 장으로 시작해요', picture: IMG + 'square.png', focus: 'left',
    pillars: [{ head: '정밀 가공', body: '다섯 축 장비로 아주 작게 깎아요' }, { head: '품질 검사', body: '모든 부품을 측정기로 확인해요' }, { head: '제때 납품', body: '약속한 날짜에 맞춰 보내 드려요' }] },
  { kind: 'scene', eyebrow: '공장', line: '안산 공장의 아침', picture: IMG + 'wide.png', focus: 'right' },
  { kind: 'numbers', eyebrow: '숫자로 보는 회사', title: '고객이 다시 찾는 이유', stats: [{ number: '340곳', label: '거래 고객사' }, { number: '0.02%', label: '불량률' }, { number: '99.1%', label: '납기 준수율' }], note: '2025년 12월 기준' },
  { kind: 'products', eyebrow: '제품', title: '주요 부품', items: [{ name: '정밀 샤프트', body: '장비 구동부에 들어가는 축이에요', picture: IMG + 'p1.png' }, { name: '진공 블록', body: '반도체 공정 챔버용 블록이에요', picture: IMG + 'p2.png', focus: 'top' }, { name: '의료용 핀', body: '수술 기구에 쓰는 작은 핀이에요', picture: IMG + 'p3.png' }] },
  { kind: 'process', eyebrow: '진행 방식', title: '주문은 이렇게 진행돼요', steps: [{ head: '도면 상담', body: '도면을 보고 가공 방법을 정해요' }, { head: '견적', body: '사흘 안에 보내 드려요' }, { head: '가공' }] },
  { kind: 'proof', eyebrow: '고객의 말', title: '고객이 *직접* 말해요', quote: { text: '아크메정밀 덕분에 장비 조립 일정이 두 주 빨라졌어요', who: '아크메메디칼 구매팀 김하늘 팀장' } },
  { kind: 'history', eyebrow: '연혁', title: '한 걸음씩 걸어온 길', items: [{ when: '2009', what: '안산에서 창업' }, { when: '2014', what: '의료기기 부품 시작' }, { when: '2019', what: '두 번째 공장 준공' }] },
  { kind: 'contact', eyebrow: '문의', line: '부품 견적이 필요하면\n*연락 주세요*', offer: '첫 견적 무료', person: '영업팀 박서준 이사', email: 'sales@acme-precision.example', phone: '031-555-0142', website: 'acme-precision.example', address: '경기도 안산시 단원구 예시로 12' },
]
const EN1: DeckSlide[] = [
  { kind: 'cover', headline: 'Your files,\nalways back', picture: IMG + 'portrait.png' },
  { kind: 'about', eyebrow: 'About us', statement: 'Backups for teams *without an IT department*' },
  { kind: 'offer', eyebrow: 'What we do', title: 'We keep a copy of everything', pillars: [{ head: 'Hourly', body: 'Saved every hour' }, { head: 'Private', body: 'Encrypted end to end' }, { head: 'Simple', body: 'No setup to learn' }] },
  { kind: 'proof', eyebrow: 'Customers', title: 'Teams that trust us', names: ['Acme Studio', 'Acme North', 'Acme Harbor', 'Acme Pine & Co', 'Acme Labs', 'Acme <Foods>'] },
  { kind: 'history', eyebrow: 'Trust', title: 'Checked by others', trust: ['ISO 27001', 'SOC 2 Type II', 'Startup of the year'] },
  { kind: 'contact', line: 'Talk to us', email: 'hello@acmecloud.example' },
]
function doc1(theme: DeckTheme, lang: Locale, slides: DeckSlide[], brand: string): DeckDoc {
  const company = lang === 'ko' ? '아크메정밀' : 'Acme Cloud "&" <Co>'
  return { theme, lang, title: `${company} deck`, company, website: lang === 'ko' ? 'acme-precision.example' : null, brand, logo: lang === 'ko' ? LOGO : null,
    slides, pics: PICS, notes: slides.map((s) => (s.kind === 'numbers' ? ['출처: 회사 소개.md — "…340곳…"'] : [])) }
}

// ── round 2: every figure, an accent, pictures and their notes ──────────────────────────────────────────────────
const KO2: DeckSlide2[] = [
  { kind: 'cover', headline: '정밀 부품을\n*제때* 만드는 회사', sub: '반도체 장비와 의료기기 부품', picture: IMG + 'wide.png', focus: 'bottom' },
  { kind: 'about', statement: '반도체 장비에 들어가는 *정밀 부품*을 만듭니다', figure: { kind: 'hub', center: '우리의\n기술', items: [{ icon: 'search', label: '설계' }, { icon: 'wrench', label: '가공' }, { icon: 'clipboard-check', label: '검사' }] } },
  { kind: 'opening', line: '도면 한 장이면\n충분해요', sub: '첫 견적은 무료예요' },
  { kind: 'needs', title: '부품 때문에 일정이 밀린다면', figure: { kind: 'merge', inputs: ['전화', '이메일', '방문'], target: { icon: 'inbox', head: '한곳으로', body: '도면대로 정확하게 만들어요' } } },
  { kind: 'offer', title: '설계부터 납품까지', sub: '도면 한 장으로 시작해요', figure: { kind: 'layers', key: 2, items: [{ head: '납품', body: '약속한 날짜에' }, { head: '가공', stack: true }, { head: '설계' }] } },
  { kind: 'numbers', title: '숫자로 보는 회사', note: '2025년 12월 기준', figure: { kind: 'figures', items: [{ number: '340곳', label: '고객사' }, { number: '0.02%', label: '불량률' }, { number: '99.1%', label: '납기 준수율' }] } },
  { kind: 'numbers', title: '해마다 늘어요', figure: { kind: 'line', points: [{ x: '2022', value: '12곳' }, { x: '2023', value: '19곳' }, { x: '2024', value: '27곳' }, { x: '2025', value: '40곳' }] } },
  { kind: 'numbers', title: '분야별 고객사', figure: { kind: 'bars', items: [{ label: '반도체', value: '340곳' }, { label: '의료', value: '120곳' }, { label: '로봇', value: '60곳' }] } },
  { kind: 'numbers', title: '품질 지표', figure: { kind: 'donut', items: [{ value: '80.2%', label: '재주문' }, { value: '98%', label: '납기' }] } },
  { kind: 'products', title: '주요 부품', figure: { kind: 'cards', items: [{ name: '정밀 샤프트', body: '장비 구동부의 축', picture: IMG + 'p1.png' }, { name: '진공 블록', picture: IMG + 'p2.png' }, { name: '의료용 핀', picture: IMG + 'p3.png' }, { name: '시제품', picture: IMG + 'cut.png' }] } },
  { kind: 'products', title: '맞춤 가공도 해요', figure: { kind: 'grid', items: [{ icon: 'package', head: '시제품', body: '한 개부터', tags: ['ISO'] }, { icon: 'truck', head: '소량 양산', body: '필요한 만큼' }, { icon: 'settings', head: '재주문', body: '같은 품질로' }] } },
  { kind: 'process', title: '주문은 이렇게 진행돼요', figure: { kind: 'flow', steps: [{ icon: 'headset', head: '상담', body: '도면을 봐요' }, { head: '견적' }, { head: '가공' }, { head: '납품' }] } },
  { kind: 'process', title: '한 바퀴 돌아요', figure: { kind: 'cycle', steps: [{ icon: 'search', head: '설계' }, { icon: 'wrench', head: '가공' }, { icon: 'clipboard-check', head: '검사' }], center: '한 바퀴' } },
  { kind: 'proof', title: '조립 일정을 앞당긴 사례', figure: { kind: 'compare', before: { label: '이전', head: '자주 멈춤', items: ['부품이 늦어요', '품질이 달라요'] }, after: { label: '지금', head: '두 주 단축', items: ['제때 와요', '늘 같아요'] } } },
  { kind: 'proof', title: '함께 일하는 고객사', names: ['아크메전자', '아크메메디칼', '아크메테크', '아크메로보틱스'] },
  { kind: 'history', title: '한 걸음씩 걸어왔어요', figure: { kind: 'timeline', items: [{ when: '2009', head: '창업' }, { when: '2014', head: '의료 부품', body: '첫 수출' }, { when: '2019', head: '두 번째 공장' }], next: { head: '세 번째 공장' } } },
  { kind: 'contact', line: '부품 견적이 필요하면\n연락 주세요', offer: '첫 견적 무료', person: '영업팀 박서준 이사', email: 'sales@acme-precision.example', phone: '031-555-0142', website: 'https://www.acme-precision.example/', address: '경기도 안산시 단원구 예시로 12' },
] as DeckSlide2[]
const EN2: DeckSlide2[] = [
  { kind: 'cover', headline: 'Backups for\n*small teams*', picture: IMG + 'portrait.png' },
  { kind: 'about', statement: 'We keep the files of small teams safe', figure: { kind: 'compare', before: { label: 'Before', head: 'Lost files' }, after: { label: 'Now', head: 'One click back' } } },
  { kind: 'offer', title: 'Three things we do', figure: { kind: 'hub', center: 'Core', items: [{ icon: 'search', label: 'Save' }, { icon: 'settings', label: 'Lock' }, { icon: 'truck', label: 'Restore' }, { icon: 'inbox', label: 'Report' }] } },
  { kind: 'needs', title: 'Made for teams like yours', figure: { kind: 'grid', items: [{ icon: 'package', head: 'Studios', body: 'Big files, no IT' }, { icon: 'headset', head: 'Clinics', body: 'Records kept safe' }] } },
  { kind: 'numbers', title: 'Where customers come from', figure: { kind: 'funnel', stages: ['Visit', 'Try', 'Buy'] } } as unknown as DeckSlide2,
  { kind: 'proof', quote: { text: 'We got a whole folder back in two minutes', who: 'Jae Kim, Northwind' } } as unknown as DeckSlide2,
  { kind: 'contact', line: 'Start your\nfree month', email: 'hello@acmecloud.example' },
] as DeckSlide2[]
function doc2(theme: DeckTheme, lang: Locale, slides: DeckSlide2[], brand: string, over: Partial<DeckDoc2> = {}): DeckDoc2 {
  const company = lang === 'ko' ? '아크메정밀' : 'Acme Cloud'
  return {
    v: 2, theme, lang, title: `${company} deck`, company, website: lang === 'ko' ? 'acme-precision.example' : 'acmecloud.example', brand, sampled: null,
    logo: LOGO, pattern: 'dots', seed: 7, slides,
    sections: slides.map((s, i) => (s.kind === 'cover' ? (lang === 'ko' ? '표지' : 'Cover') : s.kind === 'contact' ? (lang === 'ko' ? '마무리' : 'Contact') : `${lang === 'ko' ? '섹션' : 'Part'} ${i}`)),
    pics: PICS,
    picNotes: { [IMG + 'wide.png']: { lettering: false, calm: 'left', tone: 'dark' }, [IMG + 'portrait.png']: { lettering: false, calm: 'none', tone: 'dark' }, [IMG + 'square.png']: { lettering: false, calm: 'left', tone: 'light' } },
    accents: {}, treat: {}, notes: slides.map(() => []), ...over,
  }
}

// ── the cases ────────────────────────────────────────────────────────────────────────────────────────────────────
export interface GoldenCase { name: string; lang: Locale; title: string; out: DeckOut }
export function goldenCases(): GoldenCase[] {
  const cases: GoldenCase[] = []
  for (const theme of ['paper', 'ink', 'brand'] as const) {
    const ko = doc1(theme, 'ko', KO1, '#1e4620'), en = doc1(theme, 'en', EN1, '#ff5a1f')
    cases.push({ name: `v1 ko ${theme}`, lang: 'ko', title: ko.title, out: layoutDeck(ko) })
    cases.push({ name: `v1 en ${theme}`, lang: 'en', title: en.title, out: layoutDeck(en) })
    const ko2 = doc2(theme, 'ko', KO2, '#1e4620', { accents: { 0: ACCENT, 2: ACCENT, [KO2.length - 1]: ACCENT }, pattern: theme === 'ink' ? 'contours' : theme === 'brand' ? 'lines' : 'dots' })
    const en2 = doc2(theme, 'en', EN2, '#5224fd', { treat: { 0: { scrim: 'strong' } } })
    cases.push({ name: `v2 ko ${theme}`, lang: 'ko', title: ko2.title, out: layoutDeck2(ko2) })
    cases.push({ name: `v2 en ${theme}`, lang: 'en', title: en2.title, out: layoutDeck2(en2) })
  }
  // a brand colour without hue, a sampled accent, and a deck in Japanese (its own fonts and line rules)
  cases.push({ name: 'v2 ko paper grey sampled', lang: 'ko', title: 'grey', out: layoutDeck2(doc2('paper', 'ko', KO2.slice(0, 6), '#777777', { sampled: '#b04a2f' })) })
  const ja = doc2('ink', 'ja', [{ kind: 'cover', headline: '精密部品を\n*時間通りに*' }, { kind: 'about', statement: '半導体装置の部品を作っています' }, { kind: 'contact', line: 'お気軽にどうぞ', email: 'sales@acme-precision.example' }] as DeckSlide2[], '#1f3a93')
  cases.push({ name: 'v2 ja ink', lang: 'ja', title: ja.title, out: layoutDeck2(ja) })
  return cases
}

const FONT_CSS = '/vendor/fonts/pretendard.css'
const CREATED = '2026-11-06T09:00:00.000Z'

/** One case's hashes: the display list, the preview, each slide's page, the PowerPoint file (fonts embedded only when
 * `fonts`), the typst source and its files. */
export function goldenHashes(c: GoldenCase, o: { fonts: boolean }): Record<string, string> {
  const h: Record<string, string> = {}
  h.display = sha(JSON.stringify({ slides: c.out.slides, problems: c.out.problems, typeOnly: c.out.typeOnly, look: c.out.look }))
  h.html = sha(deckHtml(c.out, { fontCss: FONT_CSS, lang: c.lang, title: c.title }))
  h.pages = sha(c.out.slides.map((s) => slidePage(s, FONT_CSS, 'pics/')).join('\n\u0000\n'))
  h.pptx = shaZipEntries(buildPptx(c.out, { title: c.title, lang: c.lang, read: readPic, fonts: null, created: CREATED, svgPng: () => ACCENT_PNG }))
  if (o.fonts) {
    const dir = pretendardDir()
    if (!dir) throw new Error('the bundled Pretendard is missing (resources/fonts/pretendard)')
    h.pptxFonts = shaZipEntries(buildPptx(c.out, { title: c.title, lang: c.lang, read: readPic, fonts: dir, created: CREATED, svgPng: () => ACCENT_PNG }))
  }
  const t = buildTypst(c.out, { title: c.title, lang: c.lang, read: readPic })
  h.typst = sha(t.source)
  h.typstFiles = sha(t.files.map(([name, bytes]) => `${name}:${sha(bytes)}`).join('\n'))
  return h
}

/** The typst source and files of a case, to compile to a PDF by hand (before/after a refactor). */
export function typstOf(c: GoldenCase): { source: string; files: [string, Uint8Array][] } {
  return buildTypst(c.out, { title: c.title, lang: c.lang, read: readPic })
}
