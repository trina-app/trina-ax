// A file the answer made or read, seen inside the answer card: a page as a picture (PDF, Word, Excel, PowerPoint, drawn
// by the team server), text (Markdown as markdown, CSV/TSV as a table), and Save through the host (ui/download-file).
// The bytes come through the MCP connection by the page-only tool ask_file (server agent/file-view.ts); the card's
// frame itself loads nothing.
import { ChevronLeft, ChevronRight, Download, Loader2, Maximize2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

export interface FileApi {
  /** one page as a data URL, or the text, or why not */
  load: (path: string, mode: 'page' | 'text', page?: number) => Promise<{ image?: string; page?: number; pages?: number; text?: string; cut?: boolean; error?: string }>
  /** saved through the host: null when done, else why not; absent when the host cannot save */
  download?: (path: string) => Promise<string | null>
  /** the card fills the host's window; absent when the host has no full screen */
  fullscreen?: () => void
}

const extOf = (p: string) => (/\.([a-z0-9]{1,8})$/i.exec(p)?.[1] ?? '').toLowerCase()
export const viewOf = (p: string): 'page' | 'text' | null => {
  const e = extOf(p)
  return ['pdf', 'docx', 'xlsx', 'pptx'].includes(e) ? 'page' : ['csv', 'tsv', 'md', 'txt'].includes(e) ? 'text' : null
}

/** a CSV or TSV's first rows (quotes kept simple: "a,b" stays one cell) */
export function rowsOf(text: string, tab: boolean, max = 200): string[][] {
  const sep = tab ? '\t' : ','
  const rows: string[][] = []
  for (const line of text.split(/\r?\n/)) {
    if (rows.length >= max) break
    if (!line.trim()) continue
    const cells: string[] = []
    let cur = '', q = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') q = false; else cur += ch }
      else if (ch === '"') q = true
      else if (ch === sep) { cells.push(cur); cur = '' }
      else cur += ch
    }
    cells.push(cur)
    rows.push(cells.slice(0, 30))
  }
  return rows
}

export function FileViewer({ path, api, close, preview }: { path: string; api: FileApi; close: () => void; preview?: string }) {
  const mode = preview ? null : viewOf(path)
  const [page, setPage] = useState(1)
  const [got, setGot] = useState<Awaited<ReturnType<FileApi['load']>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState<string | null>(null)
  useEffect(() => {
    if (!mode) return
    let live = true
    setBusy(true)
    api.load(path, mode, page).then((r) => { if (live) { setGot(r); setBusy(false) } }, () => { if (live) { setGot({ error: 'The file could not be shown here.' }); setBusy(false) } })
    return () => { live = false }
  }, [path, mode, page])
  const e = extOf(path)
  const save = async () => { if (!api.download) return; setSaving('…'); setSaving(await api.download(path).catch(() => 'The file could not be saved.')) }
  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-line bg-card">
      <div className="flex items-center gap-1.5 border-b border-line px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink" title={path}>{path.split('/').pop()}</span>
        {got?.pages && got.pages > 1 && (
          <span className="flex items-center gap-0.5 text-[12px] text-muted">
            <button type="button" aria-label="Previous page" disabled={page <= 1 || busy} onClick={() => setPage((p) => p - 1)} className="cursor-pointer rounded p-0.5 hover:bg-soft disabled:opacity-40"><ChevronLeft className="size-4" /></button>
            {got.page ?? page} / {got.pages}
            <button type="button" aria-label="Next page" disabled={page >= got.pages || busy} onClick={() => setPage((p) => p + 1)} className="cursor-pointer rounded p-0.5 hover:bg-soft disabled:opacity-40"><ChevronRight className="size-4" /></button>
          </span>
        )}
        {api.fullscreen && <button type="button" aria-label="Full screen" title="Full screen" onClick={api.fullscreen} className="cursor-pointer rounded p-1 text-muted hover:bg-soft hover:text-ink"><Maximize2 className="size-3.5" /></button>}
        {api.download && <button type="button" aria-label="Save" title="Save" onClick={() => void save()} className="cursor-pointer rounded p-1 text-muted hover:bg-soft hover:text-ink"><Download className="size-3.5" /></button>}
        <button type="button" aria-label="Close" onClick={close} className="cursor-pointer rounded p-1 text-muted hover:bg-soft hover:text-ink"><X className="size-3.5" /></button>
      </div>
      {saving && saving !== '…' && <p className="px-2.5 pt-1.5 text-[12px] text-bad" role="alert">{saving}</p>}
      <div className="max-h-[32rem] overflow-auto">
        {preview && <img src={preview} alt={path.split('/').pop()} className="block w-full" />}
        {!mode && !preview && <p className="p-3 text-[13px] text-muted">This file cannot be shown here.{api.download ? ' Save it to open it.' : ''}</p>}
        {mode && busy && !got && <div className="flex items-center gap-2 p-3 text-[13px] text-muted"><Loader2 className="size-4 animate-spin" aria-hidden />Drawing the file…</div>}
        {got?.error && <p className="p-3 text-[13px] text-bad">{got.error}</p>}
        {got?.image && <img src={got.image} alt={`Page ${got.page ?? page}`} className={`block w-full ${busy ? 'opacity-60' : ''}`} />}
        {got?.text !== undefined && (e === 'md'
          ? <div className="answer prose prose-sm max-w-none p-3 text-[13px]"><Markdown remarkPlugins={[remarkGfm]} skipHtml>{got.text}</Markdown></div>
          : e === 'csv' || e === 'tsv'
            ? <table className="w-full border-collapse text-[12px]"><tbody>{rowsOf(got.text, e === 'tsv').map((r, i) => (
                <tr key={i} className={i === 0 ? 'bg-soft font-semibold' : 'border-t border-line'}>{r.map((c, j) => <td key={j} className="px-2 py-1 whitespace-nowrap text-ink">{c}</td>)}</tr>
              ))}</tbody></table>
            : <pre className="p-3 text-[12px] whitespace-pre-wrap text-ink">{got.text}</pre>)}
        {got?.cut && <p className="px-3 pb-2 text-[11.5px] text-muted">Only the start of the file is shown.</p>}
      </div>
    </div>
  )
}
