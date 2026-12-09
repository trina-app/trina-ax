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
  BRAND_FONTS, BRAND_LOGO_MAX_BYTES, BRAND_NEUTRAL, BRAND_THEMES, brandTokens, brandWarnings, checkTeamIcon, HEX_RE, imageInfo,
  type BrandKitFields, type TeamIconFile, type TeamIconProblem,
} from '@mycel/shared'
import type { AdminBrandResponse, BrandKit, BrandKitInput, BrandLogoInfo, BrandResponse, Locale } from '@mycel/shared/api'
import { fail, HttpError } from '../http/errors'
import { writeAtomic } from '../system/streams'
import { TEXT as ICON_TEXT, readTeamIcon } from './team-icon'

/** The one kit of phase 1 (a per-project kit is phase 2: the design's Q6). */
export const TEAM_KIT_ID = 'team'

/** Realtime notice: the brand kit changed (open Admin › Brand pages and previews read it again). Carries nothing. */
export const BRAND_CHANGED = { type: 'notice', data: { level: 'info', code: 'brand_changed', message: '' } } as const

type T = Record<Locale, string>
const t = (ko: string, en: string, id: string, ja: string, es: string, zh: string): T => ({ ko, en, id, ja, es, zh })
/** Words of the refusals that are not the team logo's. */
export const BRAND_TEXT = {
  stale: t('다른 관리자가 브랜드를 먼저 저장했어요. 새로 불러온 뒤 다시 저장해 주세요.', 'Another admin saved the brand first. Reload it and save again.', 'Admin lain sudah menyimpan merek lebih dulu. Muat ulang lalu simpan lagi.', '別の管理者が先にブランドを保存しました。読み込み直してからもう一度保存してください。', 'Otro administrador guardó la marca antes. Vuelva a cargarla y guarde otra vez.', '另一位管理员先保存了品牌。请重新加载后再保存。'),
  noUpload: t('올린 로고가 없어요. 로고를 먼저 올려 주세요.', 'No logo has been uploaded. Upload a logo first.', 'Belum ada logo yang diunggah. Unggah logo dulu.', 'アップロードされたロゴがありません。先にロゴをアップロードしてください。', 'No se ha subido ningún logo. Suba primero un logo.', '还没有上传标志。请先上传标志。'),
  svgUnavailable: t('이 서버에서는 SVG 로고를 그릴 수 없어요. PNG로 올려 주세요.', 'This server cannot draw an SVG logo. Upload it as a PNG.', 'Server ini tidak bisa menggambar logo SVG. Unggah sebagai PNG.', 'このサーバーではSVGロゴを描画できません。PNGでアップロードしてください。', 'Este servidor no puede dibujar un logo SVG. Súbalo como PNG.', '此服务器无法绘制SVG标志。请以PNG格式上传。'),
  svgBad: t('SVG 로고를 그리지 못했어요. 다른 파일이나 PNG로 올려 주세요.', "The SVG logo couldn't be drawn. Upload another file or a PNG.", 'Logo SVG tidak bisa digambar. Unggah berkas lain atau PNG.', 'SVGロゴを描画できませんでした。別のファイルかPNGをアップロードしてください。', 'No se pudo dibujar el logo SVG. Suba otro archivo o un PNG.', '无法绘制SVG标志。请上传其他文件或PNG。'),
  type: t('PNG, JPEG, WebP, SVG 이미지만 올릴 수 있어요.', 'Only PNG, JPEG, WebP or SVG images can be used.', 'Hanya gambar PNG, JPEG, WebP, atau SVG yang bisa dipakai.', 'PNG、JPEG、WebP、SVG画像のみ使用できます。', 'Solo se pueden usar imágenes PNG, JPEG, WebP o SVG.', '只能使用PNG、JPEG、WebP或SVG图片。'),
} as const

const say = (w: T, locale: Locale) => w[locale] ?? w.en

// ---------------- the uploaded logo ----------------
export const brandLogoFile = (dataDir: string) => path.join(dataDir, 'brand-logo')
const versionOf = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16)

/** The uploaded logo, or null (none, or a file that is no longer one we accept). */
export function readBrandLogo(dataDir: string): TeamIconFile | null {
  const file = brandLogoFile(dataDir)
  let st: fs.Stats
  try { st = fs.statSync(file) } catch { return null }
  if (!st.isFile() || st.size > BRAND_LOGO_MAX_BYTES) return null
  try {
    const bytes = new Uint8Array(fs.readFileSync(file))
    const info = imageInfo(bytes)
    if (info && checkTeamIcon(bytes, info.type).ok) return { bytes, ...info, version: versionOf(bytes) }
  } catch { /* unreadable: none */ }
  return null
}

const refuseIcon = (problem: TeamIconProblem, locale: Locale): never =>
  fail(problem === 'too_big' ? 'payload_too_large' : 'validation', problem === 'type' ? say(BRAND_TEXT.type, locale) : say(ICON_TEXT[problem], locale), {
    params: { reason: problem },
    ...(problem === 'too_big' ? {} : { fields: { [problem === 'type' ? 'query.type' : 'body']: problem } }),
  })

/** Draws an SVG to a PNG, or null (onboarding/svg-raster.ts rasteriseSvg; tests pass their own). 'unavailable': this
 * server has no browser for it. */
export type SvgDrawer = (svg: Uint8Array) => Promise<Buffer | null | 'unavailable'>

/** Read the upload (at most 1 MiB), check it (an SVG drawn to a PNG first) and store it in place of the old one. */
export async function saveBrandLogo(dataDir: string, body: AsyncIterable<Uint8Array>, declared: string, locale: Locale, drawSvg: SvgDrawer): Promise<TeamIconFile> {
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
    const png = await drawSvg(bytes)
    if (png === 'unavailable') return fail('unavailable', say(BRAND_TEXT.svgUnavailable, locale), { params: { reason: 'svg_unavailable' } })
    if (!png) return fail('validation', say(BRAND_TEXT.svgBad, locale), { params: { reason: 'svg' }, fields: { body: 'svg' } })
    bytes = new Uint8Array(png)
    type = 'image/png'
  }
  const r = checkTeamIcon(bytes, type)
  if (!r.ok) return refuseIcon(r.problem, locale)
  await writeAtomic([bytes], brandLogoFile(dataDir), 0o600)
  return { bytes, type: r.type, width: r.width, height: r.height, version: versionOf(bytes) }
}

export function removeBrandLogo(dataDir: string): boolean {
  try { fs.rmSync(brandLogoFile(dataDir)); return true } catch { return false }
}

export const brandLogoInfo = (i: TeamIconFile): BrandLogoInfo => ({ version: i.version, width: i.width, height: i.height, size: i.bytes.byteLength })

// ---------------- the kit ----------------
interface Row {
  name: string; logo: string | null; primary: string; secondary: string | null; font: string; footer: string; footer_flags: string
  theme: string; version: number; updated_by: string | null; updated_at: string
}

export function readBrandRow(db: Database): Row | null {
  return db.query(`SELECT name, logo, "primary", secondary, font, footer, footer_flags, theme, version, updated_by, updated_at FROM brand_kits WHERE id = ?`).get(TEAM_KIT_ID) as Row | null
}

const oneOf = <V extends string>(list: readonly V[], v: string, d: V): V => ((list as readonly string[]).includes(v) ? (v as V) : d)

/** A saved row as kit fields (a value an older or newer build wrote that this one does not know reads as the default). */
function rowFields(r: Row): BrandKitFields {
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
  if (fields.logo === 'team-icon') { const i = readTeamIcon(dataDir); return i ? `/api/brand/logo?source=team-icon&v=${i.version}` : null }
  if (fields.logo === 'upload') { const i = readBrandLogo(dataDir); return i ? `/api/brand/logo?source=upload&v=${i.version}` : null }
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
    logos: { teamIcon: readTeamIcon(dataDir)?.version ?? null, upload: readBrandLogo(dataDir)?.version ?? null },
    profileColors: s.profileColors.filter((c) => HEX_RE.test(c)),
    warnings: brandWarnings(st.fields),
  }
}

/** Save the kit when `expected` is still the saved version (0: none saved). The version check and the write are one
 * statement, so two admins saving at once never both win. Returns the changed fields (for the audit), or 'stale'. */
export function saveBrandKit(db: Database, input: BrandKitInput, expected: number, userId: string, now = new Date()): { changed: Record<string, unknown>; version: number } | 'stale' {
  const before = readBrandRow(db)
  const prev = before ? rowFields(before) : null
  const flags = JSON.stringify({ pageNumbers: input.pageNumbers, confidential: input.confidential })
  const at = now.toISOString()
  const vals = [input.name, input.logo, input.primary, input.secondary, input.font, input.footer, flags, input.theme, userId, at]
  let changes: number
  if (expected === 0) {
    changes = db.run(`INSERT OR IGNORE INTO brand_kits (id, name, logo, "primary", secondary, font, footer, footer_flags, theme, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`, [TEAM_KIT_ID, ...vals]).changes
  } else {
    changes = db.run(`UPDATE brand_kits SET name = ?, logo = ?, "primary" = ?, secondary = ?, font = ?, footer = ?, footer_flags = ?, theme = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ?`, [...vals, TEAM_KIT_ID, expected]).changes
  }
  if (!changes) return 'stale'
  const changed = Object.fromEntries((Object.keys(input) as (keyof BrandKitInput)[]).filter((k) => !prev || JSON.stringify(prev[k]) !== JSON.stringify(input[k])).map((k) => [k, input[k]]))
  return { changed, version: expected === 0 ? 1 : expected + 1 }
}

export const staleBrand = (locale: Locale): never => fail('conflict', say(BRAND_TEXT.stale, locale), { params: { reason: 'stale' } })
export const noUploadedLogo = (locale: Locale): never => fail('validation', say(BRAND_TEXT.noUpload, locale), { fields: { 'body.logo': 'no_upload' }, params: { reason: 'no_upload' } })
