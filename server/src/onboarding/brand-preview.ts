// 회사 소개's company card (docs/decisions/20261213-company-profile-card.md): what the saved state shows before
// "저장하고 계속", from what the owner's latest website reading already kept (brand-assets.ts, site-icon.ts). Nothing
// is fetched here: the reading fetched every picture with web_fetch's rules (fetchBytes) and kept only PNG, JPEG or WebP
// by its bytes. This module only says which kept pictures the card shows and serves their stored copies:
//   - the logo: the team logo when the team has one; else the square icon staged for it (saving makes it the team logo,
//     welcome-result.ts applySiteIcon); else the website's logo picture; else none (the card shows an initial);
//   - up to WELCOME_BRAND_PREVIEW_PHOTOS of the website's pictures, the ones placeBrandAssets puts in first.
// A picture is named by `icon` or its row's number of that draft, never by a path. Its bytes come from the draft's
// staging folder, or, once placed, from the team file through the file layer's read check as the caller; either way
// they are checked again (PNG, JPEG or WebP by the bytes, at most BRAND_IMAGE_BYTES) and served with nosniff and a
// sandbox CSP (routes/onboarding-welcome.ts). Never SVG, never the website's address (no hotlinking).
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { teamIconUrl } from '@mycel/shared'
import { WELCOME_BRAND_PREVIEW_PHOTOS, type WelcomeBrandPreview } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { readTeamIcon } from '../admin/team-icon'
import { authorize } from '../policy/authorize'
import { assetDir, BRAND_IMAGE_BYTES, imageKind, stagedAssets, stagedSiteIcon, type BrandAssetRow } from './brand-assets'
import { latestDraftChat } from './welcome-result'

const PICTURE_PATH = '/api/onboarding/welcome/brand/picture'
const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const

const src = (n: string, v: string) => `${PICTURE_PATH}?n=${n}&v=${v}`
const short = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16)

/** A kept picture's bytes (staged, else its placed team file read as the caller), checked again; null when gone. */
function rowBytes(ctx: AppContext, userId: string, chatId: string, r: BrandAssetRow): Buffer | null {
  const check = (b: Buffer | null) => (b && b.length <= BRAND_IMAGE_BYTES && imageKind(b) ? b : null)
  if (r.file && !r.placed_path) {
    const file = path.join(assetDir(ctx.engineConfig.dataDir, chatId), path.basename(r.file))
    try {
      const st = fs.lstatSync(file)
      return st.isFile() && st.size <= BRAND_IMAGE_BYTES ? check(fs.readFileSync(file)) : null
    } catch { return null }
  }
  if (r.placed_path) {
    try {
      const a = authorize(ctx.files.fx, ctx.files.rules(), ctx.files.principal(userId), r.placed_path, 'read', { mustExist: true })
      return a.st?.isFile() && a.st.size <= BRAND_IMAGE_BYTES ? check(fs.readFileSync(a.abs)) : null
    } catch { return null }
  }
  return null
}

/** The picture is still there (staged or placed) without reading it all. */
function rowThere(ctx: AppContext, userId: string, chatId: string, r: BrandAssetRow): boolean {
  if (r.file && !r.placed_path) {
    try { return fs.lstatSync(path.join(assetDir(ctx.engineConfig.dataDir, chatId), path.basename(r.file))).isFile() } catch { return false }
  }
  if (r.placed_path) {
    try { return !!authorize(ctx.files.fx, ctx.files.rules(), ctx.files.principal(userId), r.placed_path, 'read', { mustExist: true }).st?.isFile() } catch { return false }
  }
  return false
}

/** What the company card shows (GET …/welcome/brand/preview). */
export function brandPreview(ctx: AppContext, userId: string): WelcomeBrandPreview {
  const team = readTeamIcon(ctx.config.dataDir)
  const draft = latestDraftChat(ctx, userId)
  const icon = draft ? stagedSiteIcon(ctx.engineConfig.dataDir, draft) : null
  const iconOk = !!icon && !!imageKind(Buffer.from(icon.bytes))
  const rows = draft ? stagedAssets(ctx.db, draft).images.filter((r) => rowThere(ctx, userId, draft, r)) : []
  const logoRow = rows.find((r) => r.kind === 'logo')
  const logo: WelcomeBrandPreview['logo'] = team ? { src: teamIconUrl(team.version), from: 'team' }
    : iconOk ? { src: src('icon', short(icon.bytes)), from: 'site' }
    : logoRow ? { src: src(String(logoRow.seq), (logoRow.sha256 ?? '0').slice(0, 16)), from: 'site' }
    : null
  // a photo that is the logo's own picture (the same bytes kept twice: a page shows its logo as a picture too) is
  // left out, so the card never shows the logo twice
  const logoShas = new Set([logoRow?.sha256, icon ? createHash('sha256').update(icon.bytes).digest('hex') : null].filter(Boolean))
  const photos = rows.filter((r) => r.kind === 'image' && r.width && r.height && !(r.sha256 && logoShas.has(r.sha256))).slice(0, WELCOME_BRAND_PREVIEW_PHOTOS)
    .map((r) => ({ src: src(String(r.seq), (r.sha256 ?? '0').slice(0, 16)), width: r.width!, height: r.height! }))
  return { logo, setsTeamLogo: !team && iconOk, photos }
}

/** One picture the preview named: its checked bytes and exact type, or null (gone, or not one of this draft's). */
export function brandPicture(ctx: AppContext, userId: string, n: string): { bytes: Buffer; type: (typeof TYPES)[keyof typeof TYPES] } | null {
  const draft = latestDraftChat(ctx, userId)
  if (!draft) return null
  let bytes: Buffer | null = null
  if (n === 'icon') {
    const icon = stagedSiteIcon(ctx.engineConfig.dataDir, draft)
    bytes = icon ? Buffer.from(icon.bytes) : null
  } else {
    const seq = Number(n)
    const row = stagedAssets(ctx.db, draft).images.find((r) => r.seq === seq)
    bytes = row ? rowBytes(ctx, userId, draft, row) : null
  }
  const kind = bytes ? imageKind(bytes) : null
  return bytes && kind ? { bytes, type: TYPES[kind] } : null
}
