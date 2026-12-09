// The colours, face, logo and footer the built-in slide templates (S1, S3) draw with (artifacts PR 4; the design §5).
// The brand kit's one function, `brandTokens` (shared/src/brand-tokens.ts, #1307), decides every colour: text at
// 4.5:1, marks at 3:1, colours that miss moved toward contrast. `engineTokens` hands its result to the engine's seam
// (engine/template.ts BrandTokens); `paletteOf` reads that seam back into a palette by calling `brandTokens` again on
// the kit's choices, so a template never has colour rules of its own. With no tokens: Trina's neutral ink, paper look.
import { BRAND_NEUTRAL, brandTokens, type BrandFont, type BrandTokens as KitTokens } from '@mycel/shared/brand-tokens'
import { contrast, mix, towardContrast } from '@mycel/shared/colour'
import type { DeckFont, PicInfo } from '../engine/display'
import type { BrandTokens } from '../engine/template'

export interface Palette {
  look: 'paper' | 'ink' | 'brand'
  dark: boolean
  paper: string
  ink: string
  muted: string
  line: string
  panel: string
  /** the brand as text on the page (≥ 4.5:1) */
  accent: string
  /** the brand as a mark (≥ 3:1 on the page) */
  mark: string
  mark2: string
  /** the cover's ground and its text */
  cover: string
  onCover: string
  onCoverMuted: string
  /** the cover's ground is dark (its text white) */
  coverDark: boolean
  /** chart series, in order */
  series: string[]
  /** status colours: a soft cell fill and its text (≥ 4.5:1 on that fill) */
  status: Record<'on-track' | 'at-risk' | 'late' | 'done', { fill: string; text: string; dot: string }>
  font: DeckFont
  logo: { src: string; info: PicInfo } | null
  footer: { text: string; pageNumbers: boolean; confidential: boolean }
}

/** The engine's seam from the brand kit's tokens, its logo (a team path) and that picture's size. */
export function engineTokens(kit: KitTokens, logo?: { src: string; info: PicInfo } | null, primary?: string, secondary?: string | null): BrandTokens {
  return {
    brand: primary ?? kit.colors.brand,
    ...(secondary ? { brand2: secondary } : {}),
    ink: kit.colors.ink, paper: kit.colors.paper, line: kit.colors.line,
    font: kit.font.id,
    ...(logo ? { logo: logo.src, logoInfo: logo.info } : {}),
    footer: { ...kit.footer },
    theme: kit.look,
  }
}

const FONTS: readonly DeckFont[] = ['pretendard', 'noto-serif-kr', 'malgun-gothic']
const STATUS_HUE = { 'on-track': '#16a34a', 'at-risk': '#d97706', 'late': '#dc2626', 'done': '#64748b' } as const

/** The palette of a deck. Pure: the same tokens give the same colours. */
export function paletteOf(t: BrandTokens | undefined): Palette {
  const font = (FONTS as readonly string[]).includes(t?.font ?? '') ? (t!.font as DeckFont) : 'pretendard'
  const k = brandTokens({
    name: '', logo: null,
    primary: t?.brand ?? BRAND_NEUTRAL,
    secondary: t?.brand2 ?? null,
    font: font as BrandFont,
    footer: t?.footer?.text ?? '',
    pageNumbers: t?.footer?.pageNumbers ?? true,
    confidential: t?.footer?.confidential ?? false,
    theme: t?.theme ?? 'auto',
  })
  const c = k.colors
  const dark = k.look === 'ink'
  const mark = towardContrast(c.brand, c.paper, 3, dark ? '#ffffff' : '#000000')
  const mark2 = c.brand2
  // series 3 and 4: the ink's grey and a lighter brand, each still seen on the page (3:1)
  const s3 = towardContrast(mix(c.ink, c.paper, 0.45), c.paper, 3, dark ? '#ffffff' : '#000000')
  const s4 = towardContrast(mix(mark, c.paper, 0.45), c.paper, 3, dark ? '#ffffff' : '#000000')
  const status = Object.fromEntries(Object.entries(STATUS_HUE).map(([key, hue]) => {
    const fill = mix(c.paper, hue, dark ? 0.24 : 0.13)
    const text = towardContrast(hue, fill, 4.5, dark ? '#ffffff' : '#000000')
    const dot = contrast(hue, c.paper) >= 3 ? hue : towardContrast(hue, c.paper, 3, dark ? '#ffffff' : '#000000')
    return [key, { fill, text, dot }]
  })) as Palette['status']
  const logo = t?.logo && t.logoInfo && t.logoInfo.width > 0 && t.logoInfo.height > 0 ? { src: t.logo, info: t.logoInfo } : null
  return {
    look: k.look, dark, paper: c.paper, ink: c.ink, muted: c.muted, line: c.line, panel: c.panel,
    accent: c.accent, mark, mark2, cover: c.cover, onCover: c.onCover,
    onCoverMuted: mix(c.onCover, c.cover, 0.3),
    coverDark: contrast(c.cover, '#ffffff') > contrast(c.cover, '#000000'),
    series: [mark, mark2, s3, s4],
    status, font, logo,
    footer: { text: k.footer.text, pageNumbers: k.footer.pageNumbers, confidential: k.footer.confidential },
  }
}

/** "#rrggbb" with an alpha 0–1 as "#rrggbbaa" (the display list's colours) */
export const alpha = (hex: string, a: number) => hex.slice(0, 7) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')
