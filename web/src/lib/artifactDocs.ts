// Helpers of the artifact viewer /a/<id> (pages/ArtifactView.tsx; docs/decisions/20261209-artifacts-viewer.md): the
// pager's keys, the history row's words and the Download menu's lines, names and errors, kept apart from the page so they are tested on their own.
import type { ArtifactDocExport, ArtifactDocKind, ArtifactDocTextBlock, ArtifactDocTextField, ArtifactDocTextProblem, ArtifactDocVersion } from '@mycel/shared/api'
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
  if (v.direct) return t('artifactDoc.direct.historyLine', { who })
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

// ---------------------------------------------------------------- direct text editing (components/DocTextEditor.tsx)

/** The fields' values by path, as the server sent them. */
export const fieldValues = (blocks: readonly ArtifactDocTextBlock[]): Record<string, string> =>
  Object.fromEntries(blocks.flatMap((b) => b.fields.map((f) => [f.path, f.value])))

/** The fields typed differently from what was read: what a Save sends (only these). */
export function changedFields(read: Record<string, string>, draft: Record<string, string>): { path: string; value: string }[] {
  return Object.keys(draft).filter((p) => p in read && draft[p] !== read[p]).map((p) => ({ path: p, value: draft[p]! }))
}

/** What a one-line field keeps of typed or pasted text: a line break becomes a space. */
export const oneLine = (s: string) => s.replace(/\r\n|[\r\n]/g, ' ')

/** The words under a field for a problem the server found there. */
export function problemText(p: ArtifactDocTextProblem, t: Tr): string {
  switch (p.code) {
    case 'empty': return t('artifactDoc.direct.problem.empty')
    case 'too_long': return t('artifactDoc.direct.problem.tooLong', { max: p.max ?? 0 })
    case 'control': return t('artifactDoc.direct.problem.control')
    case 'fit': return t('artifactDoc.direct.problem.fit')
    default: return t('artifactDoc.direct.problem.other')
  }
}

/** A field's name for a screen reader and the stale copy: "Level 1 heading", "Table row 2, column 3" … */
export function fieldLabel(f: ArtifactDocTextField, b: ArtifactDocTextBlock, t: Tr): string {
  const at = /\[(\d+)\](?:\[(\d+)\])?$/.exec(f.path)
  const n = at ? Number(at[1]) + 1 : 1
  switch (f.role) {
    case 'heading': return t('artifactDoc.direct.field.heading', { level: b.level ?? 1 })
    case 'para': return t('artifactDoc.direct.field.para')
    case 'bullet': return t('artifactDoc.direct.field.bullet', { n })
    case 'column': return t('artifactDoc.direct.field.column', { c: n })
    case 'cell': return t('artifactDoc.direct.field.cell', { r: n, c: at?.[2] ? Number(at[2]) + 1 : 1 })
    case 'caption': return t('artifactDoc.direct.field.caption')
    case 'callout': return t('artifactDoc.direct.field.callout')
  }
}

/** The person's changed text as one plain text to copy before loading a newer version (stale save): each changed field
 * with its name, in document order. */
export function changedText(blocks: readonly ArtifactDocTextBlock[], read: Record<string, string>, draft: Record<string, string>, t: Tr): string {
  const out: string[] = []
  for (const b of blocks) for (const f of b.fields) if (draft[f.path] !== undefined && draft[f.path] !== read[f.path]) out.push(`${fieldLabel(f, b, t)}:\n${draft[f.path]}`)
  return out.join('\n\n')
}

/** The name of a block that is not edited here (it stays "ask the AI"). */
export const ASK_AI_BLOCK: Record<string, MessageKey> = { chart: 'artifactDoc.direct.block.chart', signature: 'artifactDoc.direct.block.signature', pagebreak: 'artifactDoc.direct.block.pagebreak' }
