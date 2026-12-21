// Seeing and saving the files an answer of the company agent made, inside the answer card ("ini contohnya masih harus
// open trina ya? nanti bisa langsung?", owner, 2026-12-21). The card's frame has no network (the host's sandbox), so the
// file comes through the MCP connection: a done answer gives the card one token per file it lists (the result's _meta:
// the model never sees one), and ASK_FILE, a tool only the page may call (MCP Apps visibility ['app']), takes it and
// gives one page of the file as a picture (a PDF's page; Word, Excel and PowerPoint through LibreOffice to PDF first,
// files/office-view.ts, isolated), text (CSV, Markdown, plain text), or the whole file to save (the host's
// ui/download-file). Every call checks the person's read access to the file again; a token works only for its ask, its
// file, its person and its connection, for TOKEN_MS and USES times.
import { randomBytes } from 'node:crypto'
import type { AppContext } from '../../../context'
import type { Principal } from '../../../policy/access'
import { authorize } from '../../../policy/authorize'
import { readRegular } from '../../../files/store'
import { officePdf, officeViewer } from '../../../files/office-view'
import { pdfLayer } from '../../../files/vision'
import { teamDefaultLocale } from '../../../admin/settings'
import { audit } from '../../../admin/audit'
import type { Grant } from '../oauth'
import { ASK_UI_URI } from './ui'
import type { MadeFile } from './outputs'

export const ASK_FILE = 'ask_file'
export const FILE_TOKENS_META = 'trina/file-tokens'
export const TOKEN_MS = 30 * 60_000
export const USES = 60
/** the largest file the card saves or draws, and the most text it shows */
export const DOWNLOAD_MAX = 20 * 1024 * 1024
export const DRAW_MAX = 40 * 1024 * 1024
export const TEXT_MAX = 200 * 1024
const PAGES_MAX = 300

const OFFICE = new Set(['docx', 'xlsx', 'pptx'])
const TEXT = new Set(['csv', 'tsv', 'md', 'txt'])
const MIME: Record<string, string> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv', tsv: 'text/tab-separated-values', md: 'text/markdown', txt: 'text/plain', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', zip: 'application/zip',
}
const extOf = (p: string) => (/\.([a-z0-9]{1,8})$/i.exec(p)?.[1] ?? '').toLowerCase()

/** what the card may do with a file: see its pages, see its text, or only save it */
export const viewOf = (p: string): 'pages' | 'text' | null => {
  const e = extOf(p)
  return e === 'pdf' || OFFICE.has(e) ? 'pages' : TEXT.has(e) ? 'text' : null
}

interface Held { askId: string; path: string; userId: string; grantId: string; until: number; uses: number }
const held = new Map<string, Held>()
/** the PDF a Word, Excel or PowerPoint file became, and the page count, by file version (a few at a time) */
const drawn = new Map<string, { pdf: Uint8Array; pages: number }>()

export const askFileTool = {
  name: ASK_FILE,
  description: 'Used by the answer card only: one page of a file the team\'s AI made, as a picture, its text, or the file to save. It needs the card\'s token, which only the card has.',
  inputSchema: {
    type: 'object',
    properties: {
      ask_id: { type: 'string', maxLength: 64 }, path: { type: 'string', maxLength: 1024 }, token: { type: 'string', maxLength: 128 },
      mode: { type: 'string', enum: ['page', 'text', 'download'] }, page: { type: 'integer', minimum: 1, maximum: PAGES_MAX },
    },
    required: ['ask_id', 'path', 'token', 'mode'], additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: ASK_UI_URI, visibility: ['app'] } },
}

/** one token per file of a done answer (made and read), for this connection */
export function fileTokens(grant: Grant, askId: string, userId: string, files: readonly Pick<MadeFile, 'path'>[], now = Date.now()): Record<string, string> {
  for (const [k, h] of held) if (h.until <= now) held.delete(k)
  while (held.size > 5000) held.delete(held.keys().next().value!)
  const out: Record<string, string> = {}
  for (const f of files) {
    const token = randomBytes(24).toString('base64url')
    held.set(token, { askId, path: f.path, userId, grantId: grant.id, until: now + TOKEN_MS, uses: 0 })
    out[f.path] = token
  }
  return out
}

type Out = { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string } | { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } })[]; structuredContent?: Record<string, unknown>; isError?: boolean }
const no = (text: string): Out => ({ content: [{ type: 'text', text }], isError: true })

export async function fileCall(ctx: AppContext, grant: Grant, user: Principal, a: { ask_id: string; path: string; token: string; mode: string; page?: number }, signal?: AbortSignal, now = Date.now()): Promise<Out> {
  const h = held.get(a.token)
  if (!h || h.until <= now || h.askId !== a.ask_id || h.path !== a.path || h.userId !== user.id || h.grantId !== grant.id) return no('This file link has expired. Ask for the result again, or open the file in the Trina app.')
  if (++h.uses > USES) { held.delete(a.token); return no('This file link has been used up. Ask for the result again.') }
  let abs: string, size: number, mtime: number
  try {
    const r = authorize(ctx.files.fx, ctx.files.rules(), user, a.path, 'read')
    if (!r.st || !r.st.isFile() || r.st.nlink > 1) return no('The file is gone.')
    abs = r.abs; size = r.st.size; mtime = r.st.mtimeMs
  } catch { return no('You can no longer open this file.') }
  const e = extOf(a.path), name = a.path.split('/').pop()!
  const read = (max: number) => {
    const b = readRegular(abs, max).bytes
    if (ctx.files.quarantine.hasBytes(b)) throw new Error('quarantined')
    return b
  }
  try {
    if (a.mode === 'download') {
      if (size > DOWNLOAD_MAX) return no(`The file is larger than ${DOWNLOAD_MAX / 1024 / 1024} MB: open it in the Trina app.`)
      const b = read(DOWNLOAD_MAX)
      audit(ctx.db, { actor: user.id, action: 'remote_mcp.agent.file', target: grant.id, detail: { ask: h.askId, mode: 'download', bytes: b.length } })
      return { content: [{ type: 'resource', resource: { uri: `file:///${encodeURIComponent(name)}`, mimeType: MIME[e] ?? 'application/octet-stream', blob: Buffer.from(b).toString('base64') } }] }
    }
    if (a.mode === 'text') {
      if (!TEXT.has(e)) return no('This file has no text to show.')
      const b = read(TEXT_MAX + 4)
      const text = Buffer.from(b.subarray(0, TEXT_MAX)).toString('utf8')
      return { content: [{ type: 'text', text }], structuredContent: { kind: e, text, cut: size > TEXT_MAX } }
    }
    if (a.mode !== 'page' || viewOf(a.path) !== 'pages') return no('This file has no pages to show.')
    if (size > DRAW_MAX) return no('The file is too large to show here: save it or open it in the Trina app.')
    const key = `${a.path}:${size}:${mtime}`
    let doc = drawn.get(key)
    if (!doc) {
      const tools = ctx.files.visionTools()
      let pdf: Uint8Array = read(DRAW_MAX)
      if (OFFICE.has(e)) {
        if (!officeViewer()) return no('This server cannot draw Office files: save it or open it in the Trina app.')
        pdf = await officePdf(pdf, e, { user: user.id, workBase: ctx.files.cfg.dataDir, signal, teamLocale: teamDefaultLocale(ctx.db) })
      }
      doc = { pdf, pages: Math.max(1, (await pdfLayer(pdf, tools, signal)).length) }
      drawn.set(key, doc)
      while (drawn.size > 4) drawn.delete(drawn.keys().next().value!)
    }
    const page = Math.min(Math.max(1, a.page ?? 1), doc.pages, PAGES_MAX)
    const jpeg = await ctx.files.pdfPageImage(doc.pdf, page, signal)
    return { content: [{ type: 'image', data: Buffer.from(jpeg).toString('base64'), mimeType: 'image/jpeg' }], structuredContent: { page, pages: Math.min(doc.pages, PAGES_MAX) } }
  } catch (err) {
    if (err instanceof Error && err.message === 'quarantined') return no('This file is held for a safety check.')
    return no('The file could not be shown here: save it or open it in the Trina app.')
  }
}

export const _fileTokensForTest = held
