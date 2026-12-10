// The team's brand kit turned into tokens (docs/decisions/20261209-artifacts-brand-kit.md; the artifacts design §5): one
// function, `brandTokens`, for every place that draws with the brand. The web's Admin › Brand preview uses it as the
// admin edits; the server (server/src/admin/brand.ts) gives the same tokens to members and, from the next artifacts
// PRs, to the HTML frame, the PPTX master, the PDF and the DOCX styles. Pure code, no DOM and no Node.
//
// The colour rules are the intro deck's (server/src/intro-deck/theme.ts), on the same functions (colour.ts, which the
// deck and the promo video import too): text is white or near-black on the brand colour, whichever reaches 4.5:1; the
// brand used as text on a light page is darkened (hue kept) until it reaches 4.5:1, or near-black when it does not even
// read at 3:1 there; on the ink page it is lightened with its hue kept (lightTo). A colour that misses contrast is moved,
// never used as it is.

import { contrast, hsl, lightTo, mix, onColor, towardContrast, usableBrand } from './colour'

/** The bundled faces an admin may choose (the allow-list). Malgun Gothic is a system face: never embedded. */
export const BRAND_FONTS = ['pretendard', 'noto-serif-kr', 'malgun-gothic'] as const
export type BrandFont = (typeof BRAND_FONTS)[number]
/** auto: chosen from the primary colour (the deck's rule); paper, ink and brand are the intro deck's three themes. */
export const BRAND_THEMES = ['auto', 'paper', 'ink', 'brand'] as const
export type BrandTheme = (typeof BRAND_THEMES)[number]
export type BrandLook = Exclude<BrandTheme, 'auto'>
/** Where the logo comes from: the team logo (Admin › Team settings), an uploaded one, or none. */
export const BRAND_LOGO_SOURCES = ['team-icon', 'upload'] as const
export type BrandLogoSource = (typeof BRAND_LOGO_SOURCES)[number]

export const BRAND_LIMITS = { name: 60, footer: 80 } as const
/** The logo upload: PNG, JPEG or WebP (the team logo's checks) or an SVG the server draws to a PNG, at most 1 MiB. */
export const BRAND_LOGO_MAX_BYTES = 1024 * 1024
export const BRAND_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const
/** Trina's neutral ink: the primary colour when nothing else gives one. */
export const BRAND_NEUTRAL = '#2b2b2b'
/** The contrast every text colour reaches (WCAG AA for body text). */
export const BRAND_CONTRAST = 4.5
/** The contrast a mark (a chart bar, the second colour) reaches on the page (WCAG non-text contrast). */
export const MARK_CONTRAST = 3

export const HEX_RE = /^#[0-9a-f]{6}$/

/** The font of each choice: the CSS stack (the web preview, the HTML frame), the name an Office file names, and whether
 * exports embed it. */
export const BRAND_FONT_FACES: Record<BrandFont, { css: string; office: string; embed: boolean; serif: boolean }> = {
  'pretendard': { css: '"Pretendard", "Pretendard Variable", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif', office: 'Pretendard', embed: true, serif: false },
  'noto-serif-kr': { css: '"Noto Serif KR", "Nanum Myeongjo", "AppleMyungjo", "Batang", serif', office: 'Noto Serif KR', embed: true, serif: true },
  'malgun-gothic': { css: '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif', office: 'Malgun Gothic', embed: false, serif: false },
}

/** What a kit holds (the saved row, or the prefill before the first save). */
export interface BrandKitFields {
  name: string
  logo: BrandLogoSource | null
  primary: string
  secondary: string | null
  font: BrandFont
  footer: string
  pageNumbers: boolean
  confidential: boolean
  theme: BrandTheme
}

// ---------------- colour maths: shared with the intro deck and the promo video (colour.ts) ----------------
export { contrast, usableBrand } from './colour'
const WHITE = '#ffffff'
const NEAR_BLACK = '#111111'
type Rgb = [number, number, number]
const rgb = (hex: string): Rgb => { const n = Number.parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }

/** The look `auto` becomes for a primary colour: the intro deck's first fitting theme (theme.ts fittingThemes). */
export function autoLook(primary: string): BrandLook {
  if (!usableBrand(primary)) return 'paper'
  const [, s, l] = hsl(primary)
  if (l >= 0.8 || s < 0.25) return 'paper'
  if (contrast(primary, WHITE) >= BRAND_CONTRAST) return 'brand'
  return s >= 0.5 ? 'ink' : 'paper'
}

/** The secondary colour when none is set: a light tint of the primary on a light page, a deep shade on ink. */
export function deriveSecondary(primary: string, look: BrandLook): string {
  return look === 'ink' ? mix(primary, '#0b0b0c', 0.55) : mix(primary, WHITE, 0.78)
}

// ---------------- warnings ----------------
export type BrandWarningCode = 'primary_contrast' | 'secondary_contrast' | 'secondary_close' | 'font_not_embedded' | 'brand_look_unfit'
export interface BrandWarning {
  code: BrandWarningCode
  /** the colour's contrast as it was given (primary/secondary against the page) */
  ratio?: number
  /** the colour the outputs use instead */
  used?: string
}

/** What the admin is told before saving: a colour that misses 4.5:1 as text on the page (it will be moved, and to
 * what), a secondary too close to the primary to tell apart, a font that exports do not embed, a "brand" theme for a
 * colour that cannot carry text. Warnings never block a save. */
export function brandWarnings(k: BrandKitFields): BrandWarning[] {
  const out: BrandWarning[] = []
  const t = brandTokens(k)
  const r1 = round2(contrast(k.primary, t.colors.paper))
  if (r1 < BRAND_CONTRAST) out.push({ code: 'primary_contrast', ratio: r1, used: t.colors.accent })
  if (k.secondary) {
    const r2 = round2(contrast(k.secondary, t.colors.paper))
    if (r2 < MARK_CONTRAST) out.push({ code: 'secondary_contrast', ratio: r2, used: t.colors.brand2 })
    if (distance(k.secondary, k.primary) < CLOSE) out.push({ code: 'secondary_close' })
  }
  if (!BRAND_FONT_FACES[k.font].embed) out.push({ code: 'font_not_embedded' })
  if (k.theme === 'brand' && t.look !== 'brand') out.push({ code: 'brand_look_unfit', used: t.look })
  return out
}
const round2 = (n: number) => Math.round(n * 100) / 100
/** Two colours closer than this (RGB distance, 0–441) read as one: a dark blue and a dark green of the same lightness
 * do not, two near-identical yellows do. */
const CLOSE = 48
function distance(a: string, b: string): number {
  const p = rgb(a), q = rgb(b)
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

// ---------------- tokens ----------------
export interface BrandTokens {
  /** the theme the outputs use (auto resolved; "brand" falls back to paper for a colour that cannot carry text) */
  look: BrandLook
  font: { id: BrandFont; css: string; office: string; embed: boolean; serif: boolean }
  colors: {
    /** the brand colour as a mark (bars, the cover's ground in the brand look) */
    brand: string
    /** the secondary colour as a mark */
    brand2: string
    /** the page */
    paper: string
    /** body text on the page (≥ 4.5:1) */
    ink: string
    /** secondary text on the page (≥ 4.5:1) */
    muted: string
    /** rules and borders */
    line: string
    /** a lifted card on the page */
    panel: string
    /** the brand as text on the page (≥ 4.5:1: moved toward contrast when it was not) */
    accent: string
    /** the cover's ground and its text (≥ 4.5:1) */
    cover: string
    onCover: string
    /** text on the brand colour (≥ 4.5:1) */
    onBrand: string
  }
  footer: { text: string; pageNumbers: boolean; confidential: boolean }
  /** CSS custom properties: `--brand`, `--brand-2`, `--ink`, `--paper`, `--line`, `--font`, … */
  css: Record<`--${string}`, string>
  /** What a PPTX or DOCX writer needs: colours as "RRGGBB" (no #, upper case), the Latin and East Asian font names,
   * whether to embed it, the footer. */
  office: {
    colors: Record<'brand' | 'brand2' | 'paper' | 'ink' | 'muted' | 'line' | 'panel' | 'accent' | 'cover' | 'onCover' | 'onBrand', string>
    fontLatin: string
    fontEastAsia: string
    embedFont: boolean
    footer: string
    pageNumbers: boolean
    confidential: boolean
    dark: boolean
  }
}

const PAPER = '#f7f6f2'
/** `text` moved toward `bg` by `t` at most, as far as it still reaches `ratio` on `bg`. */
function soft(text: string, bg: string, t: number, ratio: number): string {
  for (let k = t; k > 0; k -= 0.02) { const c = mix(text, bg, k); if (contrast(c, bg) >= ratio) return c }
  return text
}

/** The look a kit draws with: its theme, or auto's choice; "brand" only when text on the colour reaches 4.5:1. */
export function lookOf(k: Pick<BrandKitFields, 'theme' | 'primary'>): BrandLook {
  if (k.theme === 'auto') return autoLook(k.primary)
  // the deck's rule (theme.ts lookFor): the brand look needs a colour that reads as one and carries text at 4.5:1
  if (k.theme === 'brand' && !(usableBrand(k.primary) && contrast(onColor(k.primary), k.primary) >= BRAND_CONTRAST)) return 'paper'
  return k.theme
}

/** The kit's tokens: one set of colours, the font and the footer for every output. Pure and deterministic. */
export function brandTokens(k: BrandKitFields): BrandTokens {
  const primary = HEX_RE.test(k.primary) ? k.primary : BRAND_NEUTRAL
  const look = lookOf({ theme: k.theme, primary })
  const secondary = k.secondary && HEX_RE.test(k.secondary) ? k.secondary : deriveSecondary(primary, look)
  let paper: string, ink: string, accent: string, cover: string, brand2: string
  if (look === 'ink') {
    paper = mix('#0b0b0c', primary, 0.045)
    ink = '#f2f2f0'
    // the deck's dark ground (theme.ts darkGround): the brand lightened with its hue kept
    accent = usableBrand(primary) ? lightTo(primary, paper, BRAND_CONTRAST, hsl(primary)[2]) : WHITE
    cover = paper
    brand2 = contrast(secondary, paper) >= MARK_CONTRAST ? secondary : lightTo(secondary, paper, MARK_CONTRAST, hsl(secondary)[2])
  } else {
    paper = look === 'brand' ? WHITE : mix(PAPER, primary, 0.02)
    ink = NEAR_BLACK
    // the deck's light ground (theme.ts lightGround): darkened when it reads at 3:1 already, else near-black type
    accent = contrast(primary, paper) >= MARK_CONTRAST ? towardContrast(primary, paper, BRAND_CONTRAST, '#000000') : '#141414'
    cover = look === 'brand' || contrast(onColor(primary), primary) >= BRAND_CONTRAST ? primary : '#141414'
    // a mark (chart bars, highlights) must still be seen on the page: 3:1 (WCAG non-text contrast)
    brand2 = towardContrast(secondary, paper, MARK_CONTRAST, '#000000')
  }
  const muted = soft(ink, paper, look === 'ink' ? 0.36 : 0.3, BRAND_CONTRAST)
  const line = mix(ink, paper, look === 'ink' ? 0.84 : 0.86)
  const panel = mix(paper, look === 'ink' ? WHITE : primary, look === 'ink' ? 0.055 : 0.04)
  const onCover = onColor(cover)
  const onBrand = onColor(primary)
  const f = BRAND_FONT_FACES[BRAND_FONT_FACES[k.font] ? k.font : 'pretendard']
  const colors = { brand: primary, brand2, paper, ink, muted, line, panel, accent, cover, onCover, onBrand }
  const footer = { text: k.footer, pageNumbers: k.pageNumbers, confidential: k.confidential }
  const css: Record<`--${string}`, string> = {
    '--brand': primary, '--brand-2': brand2, '--paper': paper, '--ink': ink, '--muted': muted, '--line': line,
    '--panel': panel, '--accent': accent, '--cover': cover, '--on-cover': onCover, '--on-brand': onBrand, '--font': f.css,
  }
  const office = {
    colors: Object.fromEntries(Object.entries(colors).map(([n, v]) => [n, v.slice(1).toUpperCase()])) as BrandTokens['office']['colors'],
    fontLatin: f.office, fontEastAsia: f.office, embedFont: f.embed, footer: k.footer, pageNumbers: k.pageNumbers, confidential: k.confidential, dark: look === 'ink',
  }
  return { look, font: { id: k.font, ...f }, colors, footer, css, office }
}

/** The tokens as one CSS rule (`selector { --brand: …; … }`); every value is a checked colour or a fixed font stack. */
export function brandCss(t: BrandTokens, selector = ':root'): string {
  return `${selector}{${Object.entries(t.css).map(([k, v]) => `${k}:${v}`).join(';')}}`
}
