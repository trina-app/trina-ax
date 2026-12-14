// The team's brand kit (Admin › Brand; docs/decisions/20261209-artifacts-brand-kit.md, the artifacts design §5). One row
// in brand_kits (id 'team', migration 144) per team in phase 1. Before the first save the kit is a prefill: the company
// profile's colours, the team logo, the team's name as the footer, Pretendard, page numbers on, theme auto; Admin › Brand
// shows it and the admin presses Save. The tokens every output uses come from shared/src/brand-tokens.ts brandTokens.
//
// The uploaded logo is one file, <data>/brand-logo, like the team logo (admin/team-icon.ts): PNG, JPEG or WebP with the
// same checks (shared/src/team-icon.ts). An SVG is code: it is drawn to a PNG by the converters' browser with scripts off
// (onboarding/svg-raster.ts) and only that PNG is kept; it is never stored or served as SVG.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import {
  BRAND_FONTS, BRAND_LOGO_MAX_BYTES, BRAND_NEUTRAL, BRAND_THEMES, brandTokens, brandWarnings, checkTeamIcon, HEX_RE, imageInfo, TEAM_ICON_MAX_PX, TEAM_ICON_MIN_PX,
  type BrandKitFields, type TeamIconFile, type TeamIconProblem,
} from '@mycel/shared'
import type { AdminBrandResponse, BrandKit, BrandKitInput, BrandLogoInfo, BrandResponse, Locale } from '@mycel/shared/api'
import { fail, HttpError } from '../http/errors'
import { writeAtomic } from '../system/streams'
import { TEXT as ICON_TEXT, readTeamIcon } from './team-icon'
import { cleanImage } from '../uploads/metadata'
import { BRAND_TEXT, say } from './brand-text'
import { SVG_RASTER_LIMITS } from '../onboarding/svg-raster'

/** The one kit of phase 1 (a per-project kit is phase 2: the design's Q6). */
export const TEAM_KIT_ID = 'team'

/** Realtime notice: the brand kit changed (open Admin › Brand pages and previews read it again). Carries nothing. */
export const BRAND_CHANGED = { type: 'notice', data: { level: 'info', code: 'brand_changed', message: '' } } as const


// ---------------- the uploaded logo ----------------
// Two files outside the team folder: <data>/brand-logo is the logo members' outputs draw, <data>/brand-logo.pending is
// an upload an admin made in Admin › Brand and has not saved yet (review of #1307: an upload never goes live before
// Save). Only owners and admins see the pending one (its preview); a save with logo "upload" moves it into place, a
// save without "upload" removes both, Cancel discards the pending one. One pending file per team: two admins uploading
// at once see the later upload (the form's save is then checked against the kit's version as usual).
export const brandLogoFile = (dataDir: string) => path.join(dataDir, 'brand-logo')
export const pendingLogoFile = (dataDir: string) => path.join(dataDir, 'brand-logo.pending')
/** A kit's two logo files: the saved one outputs use and the upload waiting for Save. The team's are the two above; a
 * project's are under <data>/project-brand/<project id>/ (artifacts/project-brand.ts). */
export interface LogoFiles { live: string; pending: string }
export const teamLogoFiles = (dataDir: string): LogoFiles => ({ live: brandLogoFile(dataDir), pending: pendingLogoFile(dataDir) })
const versionOf = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16)

export function readLogoAt(file: string): TeamIconFile | null {
  let st: fs.Stats
  try { st = fs.statSync(file) } catch { return null }
  if (!st.isFile() || st.size > BRAND_LOGO_MAX_BYTES) return null
  try {
    const bytes = new Uint8Array(fs.readFileSync(file))
    const info = imageInfo(bytes)
    if (info && checkLogo(bytes, info.type).ok) return { bytes, ...info, version: versionOf(bytes) }
  } catch { /* unreadable: none */ }
  return null
}
/** The saved logo members' outputs use, or null. */
export const readBrandLogo = (dataDir: string) => readLogoAt(brandLogoFile(dataDir))
/** The upload waiting for Save, or null. */
export const readPendingLogo = (dataDir: string) => readLogoAt(pendingLogoFile(dataDir))

/** The team logo's checks (shared/src/team-icon.ts), except that a logo's short side may be as small as 16 px: a
 * wordmark is often wide and low (review of #1307). */
export const LOGO_MIN_SHORT_PX = 16
function checkLogo(b: Uint8Array, declared: string): ReturnType<typeof checkTeamIcon> {
  const r = checkTeamIcon(b, declared)
  if (r.ok || r.problem !== 'too_small') return r
  const info = imageInfo(b)
  if (info && Math.min(info.width, info.height) >= LOGO_MIN_SHORT_PX && Math.max(info.width, info.height) >= TEAM_ICON_MIN_PX) return { ok: true, ...info }
  return r
}

const refuseIcon = (problem: TeamIconProblem, locale: Locale): never =>
  fail(problem === 'too_big' ? 'payload_too_large' : 'validation', problem === 'type' ? say(BRAND_TEXT.type, locale) : say(ICON_TEXT[problem], locale), {
    params: { reason: problem },
    ...(problem === 'too_big' ? {} : { fields: { [problem === 'type' ? 'query.type' : 'body']: problem } }),
  })

/** Draws an SVG to a PNG (onboarding/svg-raster.ts rasteriseSvg; tests pass their own). 'unavailable': this server has
 * no browser for it; 'busy': every print slot is taken now; null: it could not be drawn. */
export type SvgDrawer = (svg: Uint8Array) => Promise<Buffer | null | 'unavailable' | 'busy'>

/** The long side to draw an SVG at, so its short side reaches the team logo's 32 px even for a wide wordmark (at most
 * the logo's 4096 px; past 128:1 it stays too small and is refused as such). */
export function svgDrawSide(aspect: number): number {
  const wide = Math.max(aspect, 1 / aspect)
  return Math.min(TEAM_ICON_MAX_PX, Math.max(SVG_RASTER_LIMITS.side, Math.ceil(TEAM_ICON_MIN_PX * wide)))
}

/** Read the upload (at most 1 MiB; an SVG at most 512 KiB, drawn to a PNG first), check it, cut its metadata (camera
 * EXIF and the place a photo was taken, XMP, comments: uploads/metadata.ts) and keep it as the pending logo. */
export async function saveBrandLogo(dataDir: string, body: AsyncIterable<Uint8Array>, declared: string, locale: Locale, drawSvg: SvgDrawer, files: LogoFiles = teamLogoFiles(dataDir)): Promise<TeamIconFile> {
  const parts: Uint8Array[] = []
  try {
    for await (const ch of body) parts.push(ch)
  } catch (e) {
    if (e instanceof HttpError && e.code === 'payload_too_large') refuseIcon('too_big', locale)
    throw e
  }
  let bytes = new Uint8Array(Buffer.concat(parts))
  if (bytes.byteLength > BRAND_LOGO_MAX_BYTES) refuseIcon('too_big', locale)
  let type = declared.split(';')[0]!.trim().toLowerCase()
  if (type === 'image/svg+xml') {
    if (bytes.byteLength > SVG_RASTER_LIMITS.maxSvgBytes) return fail('payload_too_large', say(BRAND_TEXT.svgTooBig, locale), { params: { reason: 'svg_too_big' } })
    const png = await drawSvg(bytes)
    if (png === 'unavailable') return fail('unavailable', say(BRAND_TEXT.svgUnavailable, locale), { params: { reason: 'svg_unavailable' } })
    if (png === 'busy') return fail('busy', say(BRAND_TEXT.svgBusy, locale), { params: { reason: 'svg_busy' } })
    if (!png) return fail('validation', say(BRAND_TEXT.svgBad, locale), { params: { reason: 'svg' }, fields: { body: 'svg' } })
    bytes = new Uint8Array(png)
    type = 'image/png'
  }
  const r = checkLogo(bytes, type)
  if (!r.ok) return refuseIcon(r.problem, locale)
  const clean = cleanImage(bytes, LOGO_CLEAN)
  if (!clean || clean === 'animated') return refuseIcon('mismatch', locale)
  bytes = new Uint8Array(clean)
  fs.mkdirSync(path.dirname(files.pending), { recursive: true, mode: 0o700 })
  await writeAtomic([bytes], files.pending, 0o600)
  return { bytes, type: r.type, width: r.width, height: r.height, version: versionOf(bytes) }
}
/** A logo keeps its colour profile and may be animated (a document draws its first frame); no EXIF of any kind. */
const LOGO_CLEAN = { colour: true, animation: true, orientation: false }

/** Cancel in Admin › Brand: the pending upload goes. */
export function discardPendingLogo(dataDir: string, files: LogoFiles = teamLogoFiles(dataDir)): boolean {
  try { fs.rmSync(files.pending); return true } catch { return false }
}

/** After a save: "upload" with a pending file moves it into place (one rename: members see the old or the new one);
 * anything else removes the uploaded logo and the pending one. What changed, for the audit. */
export function applyLogoChoice(dataDir: string, logo: BrandKitFields['logo'], files: LogoFiles = teamLogoFiles(dataDir)): { set?: string; removed?: true } {
  if (logo === 'upload') {
    const pending = readLogoAt(files.pending)
    if (!pending) return {}
    fs.renameSync(files.pending, files.live)
    return { set: pending.version }
  }
  discardPendingLogo(dataDir, files)
  try { fs.rmSync(files.live); return { removed: true } } catch { return {} }
}

export const brandLogoInfo = (i: TeamIconFile): BrandLogoInfo => ({ version: i.version, width: i.width, height: i.height, size: i.bytes.byteLength })

// ---------------- the kit ----------------
export interface Row {
  name: string; logo: string | null; primary: string; secondary: string | null; font: string; footer: string; footer_flags: string
  theme: string; version: number; updated_by: string | null; updated_at: string
}

export function readBrandRow(db: Database): Row | null {
  return readKitRow(db, { table: 'brand_kits', key: 'id', id: TEAM_KIT_ID })
}

const oneOf = <V extends string>(list: readonly V[], v: string, d: V): V => ((list as readonly string[]).includes(v) ? (v as V) : d)

/** A saved row as kit fields (a value an older or newer build wrote that this one does not know reads as the default). */
export function rowFields(r: Row): BrandKitFields {
  let flags: { pageNumbers?: unknown; confidential?: unknown } = {}
  try { flags = JSON.parse(r.footer_flags) as typeof flags } catch { /* defaults */ }
  return {
    name: r.name,
    logo: r.logo === 'team-icon' || r.logo === 'upload' ? r.logo : null,
    primary: HEX_RE.test(r.primary) ? r.primary : BRAND_NEUTRAL,
    secondary: r.secondary && HEX_RE.test(r.secondary) ? r.secondary : null,
    font: oneOf(BRAND_FONTS, r.font, 'pretendard'),
    footer: r.footer,
    pageNumbers: flags.pageNumbers !== false,
    confidential: flags.confidential === true,
    theme: oneOf(BRAND_THEMES, r.theme, 'auto'),
  }
}

export interface PrefillSources {
  /** the company profile's colours, main first (onboarding/profile.ts; [] when there is none or it cannot be read) */
  profileColors: string[]
  /** the company's name in the profile, else '' */
  companyName: string
  teamName: string
  teamIcon: boolean
}

/** The kit before the first save (the design §5 "Default with no brand set"). */
export function prefillKit(s: PrefillSources): BrandKitFields {
  const colors = s.profileColors.filter((c) => HEX_RE.test(c))
  const name = (s.companyName || s.teamName).slice(0, 60)
  return {
    name,
    logo: s.teamIcon ? 'team-icon' : null,
    primary: colors[0] ?? BRAND_NEUTRAL,
    secondary: colors[1] ?? null,
    font: 'pretendard',
    footer: name.slice(0, 80),
    pageNumbers: true,
    confidential: false,
    theme: 'auto',
  }
}

export interface BrandState { fields: BrandKitFields; saved: boolean; version: number; updatedAt: string | null }

export function brandState(db: Database, s: () => PrefillSources): BrandState {
  const row = readBrandRow(db)
  if (row) return { fields: rowFields(row), saved: true, version: row.version, updatedAt: row.updated_at }
  return { fields: prefillKit(s()), saved: false, version: 0, updatedAt: null }
}

/** The address the kit's logo is served at, or null (no logo, or the one it names is gone). */
export function logoUrlOf(fields: BrandKitFields, dataDir: string): string | null {
  // the kit's own logo: no `source` (only owners and admins may name one, routes/brand.ts)
  const i = fields.logo === 'team-icon' ? readTeamIcon(dataDir) : fields.logo === 'upload' ? readBrandLogo(dataDir) : null
  return i ? `/api/brand/logo?v=${i.version}` : null
  return null
}

function kitOf(st: BrandState, dataDir: string): BrandKit {
  return { ...st.fields, version: st.version, updatedAt: st.updatedAt, logoUrl: logoUrlOf(st.fields, dataDir) }
}

export function brandResponse(st: BrandState, dataDir: string): BrandResponse {
  return { kit: kitOf(st, dataDir), saved: st.saved, tokens: brandTokens(st.fields) }
}

export function adminBrandResponse(st: BrandState, dataDir: string, s: PrefillSources): AdminBrandResponse {
  return {
    ...brandResponse(st, dataDir),
    prefill: st.saved ? null : { profileColors: s.profileColors.length > 0, teamIcon: s.teamIcon, teamName: !s.companyName && !!s.teamName },
    logos: { teamIcon: readTeamIcon(dataDir)?.version ?? null, upload: readBrandLogo(dataDir)?.version ?? null, pending: readPendingLogo(dataDir)?.version ?? null },
    profileColors: s.profileColors.filter((c) => HEX_RE.test(c)),
    warnings: brandWarnings(st.fields),
  }
}

/** Save the kit when `expected` is still the saved version (0: none saved). The version check and the write are one
 * statement, so two admins saving at once never both win. Returns the changed fields (for the audit), or 'stale'. */
export function saveBrandKit(db: Database, input: BrandKitInput, expected: number, userId: string, now = new Date()): { changed: Record<string, unknown>; version: number } | 'stale' {
  return saveKitRow(db, { table: 'brand_kits', key: 'id', id: TEAM_KIT_ID }, input, expected, userId, now)
}

/** Where a kit's row is: the team's (brand_kits, id 'team') or a project's (project_brand_kits, migration 379). */
export interface KitTarget { table: 'brand_kits' | 'project_brand_kits'; key: 'id' | 'project_id'; id: string }

export function readKitRow(db: Database, t: KitTarget): Row | null {
  return db.query(`SELECT name, logo, "primary", secondary, font, footer, footer_flags, theme, version, updated_by, updated_at FROM ${t.table} WHERE ${t.key} = ?`).get(t.id) as Row | null
}

/** saveBrandKit for any kit (see there). */
export function saveKitRow(db: Database, t: KitTarget, input: BrandKitInput, expected: number, userId: string, now = new Date()): { changed: Record<string, unknown>; version: number } | 'stale' {
  const before = readKitRow(db, t)
  const prev = before ? rowFields(before) : null
  const flags = JSON.stringify({ pageNumbers: input.pageNumbers, confidential: input.confidential })
  const at = now.toISOString()
  const vals = [input.name, input.logo, input.primary, input.secondary, input.font, input.footer, flags, input.theme, userId, at]
  let changes: number
  if (expected === 0) {
    changes = db.run(`INSERT OR IGNORE INTO ${t.table} (${t.key}, name, logo, "primary", secondary, font, footer, footer_flags, theme, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`, [t.id, ...vals]).changes
  } else {
    changes = db.run(`UPDATE ${t.table} SET name = ?, logo = ?, "primary" = ?, secondary = ?, font = ?, footer = ?, footer_flags = ?, theme = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE ${t.key} = ? AND version = ?`, [...vals, t.id, expected]).changes
  }
  if (!changes) return 'stale'
  const changed = Object.fromEntries((Object.keys(input) as (keyof BrandKitInput)[]).filter((k) => !prev || JSON.stringify(prev[k]) !== JSON.stringify(input[k])).map((k) => [k, input[k]]))
  return { changed, version: expected === 0 ? 1 : expected + 1 }
}

export const staleBrand = (locale: Locale): never => fail('conflict', say(BRAND_TEXT.stale, locale), { params: { reason: 'stale' } })
export const noUploadedLogo = (locale: Locale): never => fail('validation', say(BRAND_TEXT.noUpload, locale), { fields: { 'body.logo': 'no_upload' }, params: { reason: 'no_upload' } })
