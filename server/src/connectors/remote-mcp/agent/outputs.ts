// What an answer of the company agent used and made, for the answer card in AI apps (ui.ts): the files it read (its
// sources, message_sources) and the files its turn made (file_events 'create' of that turn), each checked again with the
// person's read access now (a file they can no longer read is left out). Small pictures it made go with the result as
// data URLs in the tool result's `_meta` (MCP Apps: the page gets `_meta`, the model does not), so the card can show
// them without loading anything (the host's sandbox allows no request). Other files are chips that open the chat in
// Trina.
import type { AppContext } from '../../../context'
import type { Principal } from '../../../policy/access'
import { authorize } from '../../../policy/authorize'
import { readRegular } from '../../../files/store'

export const SOURCES_MAX = 10
export const FILES_MAX = 6
/** a picture is sent inline only when it is a web image this small, and all of them together at most PREVIEW_TOTAL */
export const PREVIEW_MAX = 1.5 * 1024 * 1024
export const PREVIEW_TOTAL = 4 * 1024 * 1024
export const PREVIEW_META = 'trina/previews'

export type FileKind = 'image' | 'pdf' | 'video' | 'audio' | 'sheet' | 'slides' | 'doc' | 'other'
export interface MadeFile { path: string; name: string; kind: FileKind; size: number }

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
const extOf = (p: string) => (/\.([a-z0-9]{1,8})$/i.exec(p)?.[1] ?? '').toLowerCase()
export function kindOf(p: string): FileKind {
  const e = extOf(p)
  if (/^(png|jpe?g|gif|webp|svg|heic|bmp|tiff?)$/.test(e)) return 'image'
  if (e === 'pdf') return 'pdf'
  if (/^(mp4|mov|webm|m4v|avi|mkv)$/.test(e)) return 'video'
  if (/^(mp3|wav|m4a|ogg|flac|aac)$/.test(e)) return 'audio'
  if (/^(xlsx?|csv|tsv|ods)$/.test(e)) return 'sheet'
  if (/^(pptx?|key|odp)$/.test(e)) return 'slides'
  if (/^(docx?|md|txt|rtf|odt|hwpx?|html?)$/.test(e)) return 'doc'
  return 'other'
}

/** the person may read this team file now: its size, else null */
function readableSize(ctx: AppContext, user: Principal, rel: string): { abs: string; size: number } | null {
  try {
    const r = authorize(ctx.files.fx, ctx.files.rules(), user, rel, 'read')
    if (!r.st || !r.st.isFile() || r.st.nlink > 1) return null
    return { abs: r.abs, size: r.st.size }
  } catch { return null }
}

export function answerFiles(ctx: AppContext, user: Principal, messageId: string, turnId: string): { sources: string[]; files: MadeFile[] } {
  const made = (ctx.db.query(`SELECT path, MAX(id) AS last FROM file_events WHERE turn_id = ? AND user_id = ? AND action = 'create'
      GROUP BY path ORDER BY last DESC LIMIT 50`).all(turnId, user.id) as { path: string }[]).map(r => r.path)
  const files: MadeFile[] = []
  for (const p of made) {
    if (files.length >= FILES_MAX) break
    if (p.split('/').some(s => !s || s.startsWith('.'))) continue
    const ok = readableSize(ctx, user, p)
    if (ok) files.push({ path: p, name: p.split('/').pop()!, kind: kindOf(p), size: ok.size })
  }
  const madeSet = new Set(files.map(f => f.path))
  const sources: string[] = []
  for (const r of ctx.db.query('SELECT path FROM message_sources WHERE message_id = ? ORDER BY ord LIMIT 50').all(messageId) as { path: string }[]) {
    if (sources.length >= SOURCES_MAX) break
    if (!madeSet.has(r.path) && !sources.includes(r.path) && readableSize(ctx, user, r.path)) sources.push(r.path)
  }
  return { sources, files }
}

/** data URLs of the small web pictures among `files`, by path (checked and read again now) */
export function previewsOf(ctx: AppContext, user: Principal, files: readonly MadeFile[]): Record<string, string> {
  const out: Record<string, string> = {}
  let total = 0
  for (const f of files) {
    const mime = MIME[extOf(f.path)]
    if (!mime || f.size > PREVIEW_MAX || total + f.size > PREVIEW_TOTAL) continue
    const ok = readableSize(ctx, user, f.path)
    if (!ok) continue
    try {
      const b = readRegular(ok.abs, PREVIEW_MAX).bytes
      if (ctx.files.quarantine.hasBytes(b)) continue
      total += b.length
      out[f.path] = `data:${mime};base64,${b.toString('base64')}`
    } catch { /* gone or changed: a chip only */ }
  }
  return out
}
