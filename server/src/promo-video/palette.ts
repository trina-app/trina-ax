// Style families of the promo video (docs/DECISIONS.md "V"): the ground, the light and the accent of every beat, from
// the brand colour. The server decides which families fit a brand colour; the AI picks only among those.
//   ink  — near-black ground warmed by the brand, the brand as a fire-bright accent and glow (vivid brands)
//   deep — a ground made of the brand's own hue at night depth, a soft light tint of it as the accent (any real colour)
//   mono — graphite and white, silver light (no usable brand colour, or a premium black-and-white look)
import { fromHsl, hsl, lightTo, rgba, usableBrand } from '@mycel/shared/colour'
import { contrast, mix } from './colors'

export const FAMILIES = ['ink', 'deep', 'mono'] as const
export type Family = (typeof FAMILIES)[number]

// hsl, fromHsl, rgba, usableBrand and lightTo live in shared/src/colour.ts (moved unchanged, review of #1307)
export { fromHsl, hsl, lightTo, rgba, usableBrand } from '@mycel/shared/colour'

/** The families that fit a brand colour, best first (the server's default is the first). */
export function fittingFamilies(brand: string | null | undefined): Family[] {
  if (!usableBrand(brand)) return ['mono']
  const [, s, l] = hsl(brand)
  // a vivid colour burns well as light on black; a deep or muted one makes a better ground than a spark
  const vivid = s >= 0.55 && l >= 0.38 && l <= 0.75
  return vivid ? ['ink', 'deep', 'mono'] : ['deep', 'ink', 'mono']
}

export interface Palette {
  family: Family
  /** the ground (near-black, warmed or tinted) */
  ground: string
  /** a second, slightly lifted ground for cards and the window bar */
  ground2: string
  /** main type */
  text: string
  dim: string
  mute: string
  /** the accent as type on the ground (≥ 4.5:1) */
  accent: string
  /** the accent's light end and dark end, for the big numbers' gradient */
  accentHi: string
  accentLo: string
  /** text on an accent-filled pill */
  onAccent: string
  /** the light: glows and threads */
  glow: string
  glow2: string
  /** hairlines on the ground */
  line: string
  hasBrand: boolean
}

const PAPER = '#f4f1ea'

export function paletteFor(family: Family, brandIn: string | null | undefined): Palette {
  const has = usableBrand(brandIn)
  const brand = has ? brandIn!.toLowerCase() : '#8a8f98'
  const [h, s] = hsl(brand)
  if (family === 'mono' || !has) {
    const ground = '#0a0a0b'
    return {
      family: 'mono', ground, ground2: '#151517', text: '#dcdcd8', dim: 'rgba(235,235,232,.62)', mute: 'rgba(245,245,243,.42)',
      accent: '#ffffff', accentHi: '#ffffff', accentLo: '#9a9ca3', onAccent: '#0a0a0b', glow: '#c9ccd4', glow2: '#6c717c',
      line: 'rgba(245,245,243,.16)', hasBrand: has,
    }
  }
  if (family === 'ink') {
    const ground = mix('#0b0b0c', brand, 0.045)
    const accent = lightTo(brand, ground, 4.5, hsl(brand)[2])
    return {
      family, ground, ground2: mix('#161617', brand, 0.06), text: PAPER, dim: 'rgba(244,241,234,.68)', mute: 'rgba(244,241,234,.44)',
      accent, accentHi: mix(accent, '#ffffff', 0.45), accentLo: mix(accent, '#000000', 0.18), onAccent: contrast(accent, '#ffffff') >= contrast(accent, '#111111') ? '#ffffff' : '#111111',
      glow: brand, glow2: mix(brand, '#000000', 0.35), line: rgba(accent, 0.24), hasBrand: true,
    }
  }
  // deep: the brand's hue at night depth; the accent a soft light tint of it
  const ground = fromHsl(h, Math.min(Math.max(s, 0.3), 0.55), 0.07)
  const accent = fromHsl(h, Math.min(Math.max(s * 0.6, 0.28), 0.5), 0.74)
  const mid = fromHsl(h, Math.min(Math.max(s, 0.35), 0.6), 0.36)
  return {
    family, ground, ground2: fromHsl(h, Math.min(s, 0.4), 0.11), text: '#f1ede5', dim: 'rgba(241,237,229,.68)', mute: 'rgba(241,237,229,.44)',
    accent: contrast(accent, ground) >= 4.5 ? accent : lightTo(accent, ground, 4.5), accentHi: mix(accent, '#ffffff', 0.5), accentLo: mix(accent, mid, 0.45),
    onAccent: '#0e0e0e', glow: mid, glow2: fromHsl(h, Math.min(s, 0.5), 0.22), line: rgba(accent, 0.22), hasBrand: true,
  }
}
