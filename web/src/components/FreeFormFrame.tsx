// A free-form artifact (kind page) in the full-screen viewer /a/<id> (docs/design/artifacts.md §4.4, PR 13; decision
// docs/decisions/20261209-artifacts-freeform.md). Exactly the chat panel's way of running a page (components/
// ArtifactPanel.tsx): html, svg, mermaid and react are built into a document by lib/artifacts.ts buildArtifactDocument
// (React compiled here, outside the frame) and posted into the sandbox frame (opaque origin, /sandbox/frame, its CSP,
// vendor modules only); markdown and code are drawn by the app's own renderers, which run nothing of the page. A
// confidential artifact outside the desktop app runs no script (lib/artifacts.ts frameRunsScripts): the static frame or
// the host's diagram renderer, as in a confidential chat.
//   - The brand kit is its base only (§4.4): the server's checked CSS custom properties (--brand, --font, …) as a :root
//     style before the page's own, and the body's font. The page may use them; nothing forces its layout.
//   - Team pictures are inlined with the viewer's own rights (lib/useFrameFiles.ts); team script files never (a page
//     someone shared runs no team file of the viewer's: withholdScripts).
import { useEffect, useState } from 'react'
import type { ArtifactDocFree } from '@mycel/shared/api'
import { artifactFailure, buildArtifactDocument, FRAME_TYPES, staticSource, sucraseCompile, type CompileFn, type FrameDoc } from '../lib/artifacts'
import { isDesktop } from '../lib/desktop'
import { frameRunsScripts } from '../lib/artifacts'
import { useFrameFiles } from '../lib/useFrameFiles'
import { useT } from '../i18n'
import { CodeBlock, Markdown, MermaidBlock } from './Markdown'
import SandboxFrame, { StaticFrame } from './SandboxFrame'
import { PreviewLoading } from './ui'

let compiler: Promise<CompileFn> | null = null

/** The brand's base as a style for the frame's head: only names and values the server let through, checked again here
 * (a value could otherwise end the declaration or the style element). */
export function brandStyle(vars: Record<string, string>): string {
  const decl = Object.entries(vars).filter(([k, v]) => /^--[a-z0-9-]{1,40}$/.test(k) && /^[#A-Za-z0-9 ,."'()%-]{1,300}$/.test(v)).map(([k, v]) => `${k}:${v}`)
  if (!decl.length) return ''
  return `<style>:root{${decl.join(';')}}${vars['--font'] ? ':where(body){font-family:var(--font)}' : ''}</style>`
}

/** Put the brand style right after our <head>'s own styles: before anything the page wrote, so the page's CSS wins. */
export function withBrand(doc: string, vars: Record<string, string>): string {
  const style = brandStyle(vars)
  if (!style) return doc
  const at = doc.indexOf('</head>')
  return at < 0 ? doc : doc.slice(0, at) + style + doc.slice(at)
}

/** The HTML file Download gives: the page as the frame runs it (html as written, svg and mermaid wrapped, markdown and
 * code as text in a page). The receiver's network rules are not in the file: it is the author's page. */
export function freeFormDownload(free: Pick<ArtifactDocFree, 'type' | 'source'>, title: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  if (free.type === 'html') return free.source
  const head = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>`
  if (free.type === 'svg') return `${head}<body>${free.source}</body></html>`
  if (free.type === 'mermaid') return `${head}<body><pre class="mermaid">${esc(free.source)}</pre></body></html>`
  return `${head}<body><pre style="white-space:pre-wrap;font:14px/1.6 ui-monospace,monospace">${esc(free.source)}</pre></body></html>`
}

export default function FreeFormFrame({ free, title, confidential, onError }: { free: ArtifactDocFree; title: string; confidential: boolean; onError?: (e: string | null) => void }) {
  const t = useT()
  const scripts = frameRunsScripts({ confidential, desktop: isDesktop() })
  const inlines = free.type === 'html' || free.type === 'svg'
  const files = useFrameFiles(inlines ? free.source : null, { folder: '', scripts: false, withholdScripts: true })
  const [doc, setDoc] = useState<FrameDoc | null>(null)
  const [runtime, setRuntime] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setDoc(null)
    setRuntime(null)
    if (!FRAME_TYPES.includes(free.type) || !scripts) return
    if (inlines && !files) return
    const msgs = {
      unsupportedImports: (list: string) => t('artifact.unsupportedImports', { list }),
      compileError: (m: string) => t('artifact.compileError', { message: m }),
      noDefaultExport: t('artifact.noDefaultExport'),
    }
    void (async () => {
      const compile = free.type === 'react' ? await (compiler ??= sucraseCompile()) : null
      if (!alive) return
      const built = buildArtifactDocument(free.type, inlines && files ? files.html : free.source, location.origin, compile, msgs)
      setDoc(built.ok ? { ok: true, html: withBrand(built.html, free.brand) } : built)
    })()
    return () => { alive = false }
  }, [free, files, inlines, scripts, t])
  const failure = artifactFailure(doc, runtime)
  useEffect(() => { onError?.(failure?.error ?? null) }, [failure?.error, onError])

  if (free.type === 'markdown') return <div className="h-full overflow-auto" data-testid="artifact-free"><div className="mx-auto max-w-3xl p-6"><Markdown text={free.source} /></div></div>
  if (free.type === 'code') return <div className="h-full overflow-auto p-3" data-testid="artifact-free"><CodeBlock lang={free.language} code={free.source} /></div>
  if (!scripts) {
    if (free.type === 'mermaid') return <div className="h-full overflow-auto p-6" data-testid="artifact-free"><MermaidBlock code={free.source} /></div>
    const html = staticSource(free.type, inlines && files ? files.html : free.source)
    if (inlines && !files) return <PreviewLoading label={t('artifactDoc.loading')} />
    if (html === null) return <p className="p-6 text-sm text-muted" data-testid="static-notice">{t('artifact.needsScripts')}</p>
    return <div className="h-full" data-testid="artifact-free"><StaticFrame html={html} title={title} gutter={free.type === 'html'} className="block h-full w-full border-0 bg-canvas" /></div>
  }
  if (doc && !doc.ok) return <p className="p-6 text-sm text-danger" role="alert" data-testid="artifact-free-error">{doc.error}</p>
  if (!doc) return <PreviewLoading label={t('artifactDoc.loading')} />
  // the app's background around and behind the frame (dark in dark mode), never a white box while the page loads; the
  // page itself keeps its own look
  return (
    <div className="flex h-full flex-col bg-canvas" data-testid="artifact-free" data-sandboxed>
      {runtime && <p role="alert" className="border-b border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">{t('artifact.runtimeError', { error: runtime })}</p>}
      <SandboxFrame html={doc.html} title={title} onError={setRuntime} className="block min-h-0 w-full flex-1 border-0 bg-canvas" />
    </div>
  )
}
