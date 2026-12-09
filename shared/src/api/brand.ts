// The team's brand kit (Admin › Brand; docs/decisions/20261209-artifacts-brand-kit.md, the artifacts design §5). Owner:
// A, registered by the admin route module (server/src/routes/brand.ts). One kit per team in phase 1. Owners and admins
// read and write it here; every signed-in member reads the saved kit and its tokens (GET /api/brand), which is what a
// slide, document or dashboard is drawn with. The tokens function is shared/src/brand-tokens.ts.
import { z } from 'zod'
import { BRAND_FONTS, BRAND_LIMITS, BRAND_LOGO_MAX_BYTES, BRAND_LOGO_SOURCES, BRAND_THEMES, HEX_RE } from '../brand-tokens'
import { IsoTime } from './common'
import { binary, empty, endpoint, stream } from './endpoint'

export const BrandKitColor = z.string().regex(HEX_RE, 'a colour as #rrggbb (lower case)')
export const BrandFont = z.enum(BRAND_FONTS)
export const BrandTheme = z.enum(BRAND_THEMES)
export const BrandLogoSource = z.enum(BRAND_LOGO_SOURCES)

/** What an admin saves (PUT). `version`: the version the form was opened at (0: none saved yet); a newer one is 409. */
export const BrandKitInput = z.object({
  name: z.string().trim().max(BRAND_LIMITS.name),
  /** team-icon: the team logo; upload: the logo uploaded here (PUT /api/admin/brand/logo first); null: none */
  logo: BrandLogoSource.nullable(),
  primary: BrandKitColor,
  secondary: BrandKitColor.nullable(),
  font: BrandFont,
  footer: z.string().max(BRAND_LIMITS.footer).refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'one line, no control characters'),
  pageNumbers: z.boolean(),
  confidential: z.boolean(),
  theme: BrandTheme,
}).strict()
export type BrandKitInput = z.infer<typeof BrandKitInput>
export const PutBrandBody = BrandKitInput.extend({ version: z.number().int().nonnegative() }).strict()
export type PutBrandBody = z.infer<typeof PutBrandBody>

export const BrandKit = BrandKitInput.extend({
  /** 0 while nothing is saved (the prefill) */
  version: z.number().int().nonnegative(),
  updatedAt: IsoTime.nullable(),
  /** the logo the outputs draw now: its address with a version (GET /api/brand/logo?v=…), or null (none, or a team
   * logo or upload that is gone) */
  logoUrl: z.string().nullable(),
})
export type BrandKit = z.infer<typeof BrandKit>

export const BrandWarning = z.object({
  code: z.enum(['primary_contrast', 'secondary_contrast', 'secondary_close', 'font_not_embedded', 'brand_look_unfit']),
  ratio: z.number().optional(),
  used: z.string().optional(),
})

/** The tokens (shared/src/brand-tokens.ts BrandTokens), as plain data. */
export const BrandTokensData = z.object({
  look: z.enum(['paper', 'ink', 'brand']),
  font: z.object({ id: BrandFont, css: z.string(), office: z.string(), embed: z.boolean(), serif: z.boolean() }),
  colors: z.record(z.string(), z.string()),
  footer: z.object({ text: z.string(), pageNumbers: z.boolean(), confidential: z.boolean() }),
  css: z.record(z.string(), z.string()),
  office: z.object({
    colors: z.record(z.string(), z.string()), fontLatin: z.string(), fontEastAsia: z.string(), embedFont: z.boolean(),
    footer: z.string(), pageNumbers: z.boolean(), confidential: z.boolean(), dark: z.boolean(),
  }),
})

/** Admin › Brand: the kit (or the prefill), where the prefill came from, the warnings and the tokens. */
export const AdminBrandResponse = z.object({
  kit: BrandKit,
  /** false: nothing saved yet; the kit is filled from the company profile and the team logo until Save */
  saved: z.boolean(),
  prefill: z.object({ profileColors: z.boolean(), teamIcon: z.boolean(), teamName: z.boolean() }).nullable(),
  /** what Admin › Brand offers as the logo: the team logo's version (null: none set), the uploaded logo's (null: none) */
  logos: z.object({ teamIcon: z.string().nullable(), upload: z.string().nullable() }),
  /** colours from the company profile, offered as swatches */
  profileColors: z.array(BrandKitColor),
  warnings: z.array(BrandWarning),
  tokens: BrandTokensData,
})
export type AdminBrandResponse = z.infer<typeof AdminBrandResponse>

/** What a member's screen and the renderers read: the kit the outputs use (the prefill while none is saved) and its
 * tokens. No warnings, no upload state. */
export const BrandResponse = z.object({ kit: BrandKit, saved: z.boolean(), tokens: BrandTokensData })
export type BrandResponse = z.infer<typeof BrandResponse>

/** PUT /api/admin/brand/logo?type=…: PNG, JPEG, WebP or SVG (drawn to a PNG on the server, never kept as SVG). */
export const BrandLogoQuery = z.object({ type: z.string().min(1).max(100) })
export const BrandLogoInfo = z.object({ version: z.string(), width: z.number().int().positive(), height: z.number().int().positive(), size: z.number().int().positive() })
export type BrandLogoInfo = z.infer<typeof BrandLogoInfo>
export const BrandLogoGetQuery = z.object({
  /** team-icon or upload; omitted: the kit's own choice */
  source: BrandLogoSource.optional(),
  v: z.string().max(40).optional(),
})

export const BRAND = {
  adminBrand: endpoint({ method: 'GET', path: '/api/admin/brand', auth: 'admin', owner: 'A', response: AdminBrandResponse, summary: 'Admin › Brand: the team\'s brand kit (logo, primary and secondary colour, font, footer, theme), or, before the first save, one filled from the company profile and the team logo; the contrast warnings and the tokens the outputs use.' }),
  putAdminBrand: endpoint({ method: 'PUT', path: '/api/admin/brand', auth: 'admin', owner: 'A', body: PutBrandBody, response: AdminBrandResponse, summary: 'Save the brand kit: colours as #rrggbb, a font from the bundled list (Pretendard, Noto Serif KR, Malgun Gothic), footer at most 80 characters, theme auto/paper/ink/brand. `version` is the one the form opened (0: none saved); a newer saved kit answers 409 stale. Contrast problems are warnings: the outputs move a colour toward 4.5:1, never use it as it is. Audited (brand.update).' }),
  putAdminBrandLogo: endpoint({ method: 'PUT', path: '/api/admin/brand/logo', auth: 'admin', owner: 'A', query: BrandLogoQuery, body: binary(BRAND_LOGO_MAX_BYTES), response: BrandLogoInfo, summary: 'Upload the brand logo: PNG, JPEG or WebP up to 1 MiB, 32–4096 px a side; an SVG is drawn to a PNG on the server with scripts off (never stored or served as SVG); 503 when this server cannot draw SVG. Audited (brand.logo).' }),
  deleteAdminBrandLogo: endpoint({ method: 'DELETE', path: '/api/admin/brand/logo', auth: 'admin', owner: 'A', response: empty, status: 204, summary: 'Remove the uploaded brand logo; a kit that used it has no logo. Audited (brand.logo).' }),
  brand: endpoint({ method: 'GET', path: '/api/brand', auth: 'user', owner: 'A', response: BrandResponse, summary: 'The team\'s brand kit and its tokens, for drawing slides, documents and dashboards: the saved kit, or the prefill while none is saved. Every signed-in member.' }),
  brandLogo: endpoint({ method: 'GET', path: '/api/brand/logo', auth: 'user', owner: 'A', query: BrandLogoGetQuery, response: stream(false), summary: 'The brand logo\'s bytes (PNG, JPEG or WebP): the kit\'s own, or with `source` the team logo or the upload (Admin › Brand\'s choice). 404 when there is none. A request another site starts (Fetch Metadata) is refused.' }),
} as const

