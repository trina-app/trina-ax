// Helpers of the artifact viewer /a/<id> (pages/ArtifactView.tsx; docs/decisions/20261209-artifacts-viewer.md): the
// pager's keys, the history row's words and the Download menu's lines, names and errors, kept apart from the page so they are tested on their own.
import type { ArtifactDocExport, ArtifactDocKind, ArtifactDocVersion } from '@mycel/shared/api'
import type { MessageKey } from '../i18n/ko'

/** The page a key moves to (← → / PageUp PageDown / Home End), or null when the key is not the pager's. */
export function pageForKey(key: string, at: number, count: number): number | null {
  if (count < 1) return null
  const clamp = (n: number) => Math.max(0, Math.min(count - 1, n))
  switch (key) {
    case 'ArrowLeft': case 'PageUp': return clamp(at - 1)
    case 'ArrowRight': case 'PageDown': case ' ': return clamp(at + 1)
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}

export const KIND_LABEL: Record<ArtifactDocKind, MessageKey> = { slides: 'artifactDoc.kind.slides', document: 'artifactDoc.kind.document', dashboard: 'artifactDoc.kind.dashboard', page: 'artifactDoc.kind.page' }

type Tr = (k: MessageKey, v?: Record<string, string | number>) => string
/** A history row's line under the version: "김지민 · '표를 차트로'", "박서준 · v2로 되돌림", or just who. */
export function historyWhat(v: ArtifactDocVersion, t: Tr): string {
  const who = v.askedBy?.name ?? t('artifactDoc.someone')
  if (v.restoredFrom) return t('artifactDoc.restoredLine', { who, v: v.restoredFrom })
  if (v.request) return t('artifactDoc.askedLine', { who, request: v.request })
  return who
}

/** The Download ▾ menu's lines (the formats the server offers for it, in this order), each with its label. */
export const EXPORT_LABEL: Record<ArtifactDocExport, MessageKey> = { pptx: 'artifactDoc.export.pptx', pdf: 'artifactDoc.export.pdf', docx: 'artifactDoc.export.docx' }
export const EXPORT_ORDER: readonly ArtifactDocExport[] = ['pptx', 'pdf', 'docx']
export const exportItems = (offered: readonly ArtifactDocExport[]): ArtifactDocExport[] => EXPORT_ORDER.filter((f) => offered.includes(f))

/** The download's name from the server's Content-Disposition (filename*, then filename), else `fallback`. Only the last
 * path part, never an empty or dot name. */
export function exportFileName(header: string | null, fallback: string): string {
  let name: string | null = null
  const star = header ? /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header) : null
  if (star) { try { name = decodeURIComponent(star[1]!.trim()) } catch { name = null } }
  if (!name && header) name = /filename\s*=\s*"([^"]*)"/i.exec(header)?.[1] ?? null
  const base = (name ?? '').split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, '').trim()
  return base && !/^\.+$/.test(base) ? base : fallback
}

/** The toast's words for a failed download: the version is no longer kept, busy (the queue), too many (the limit), else
 * a plain failure. */
export function exportErrorKey(code: string | undefined, reason: unknown): MessageKey {
  if (code === 'not_found' && reason === 'version_gone') return 'artifactDoc.versionGone'
  if (code === 'rate_limited') return 'artifactDoc.exportLimit'
  if (code === 'unavailable' && reason === 'busy') return 'artifactDoc.exportBusy'
  return 'artifactDoc.exportFailed'
}
