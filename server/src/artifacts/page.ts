// Free-form artifacts as Drive artifacts (docs/design/artifacts.md §4.4, PR 13; decision
// docs/decisions/20261209-artifacts-freeform.md). A free-form page (html, react, svg, mermaid, markdown, code) is the
// built-in pseudo-template `page`: kind `page`, no layouts, content `{ type, source, language? }` (model.ts SHAPE.page).
// So it goes through everything a template artifact does: artifact_doc create / read / edit / restore, the store's file
// write and version rows, the share and its grants, the viewer's history and restore, copy, the file's life (move,
// trash). The differences:
//   - the viewer runs its source in the existing script sandbox (/sandbox/frame, opaque origin, its CSP, vendor modules
//     only), never as server-drawn static pages and never in the app origin (http.ts artifactDocPages gives `free`);
//   - the brand kit reaches it as base colours and font only (CSS custom properties, `brandVars`): no layout guarantee;
//   - downloads are HTML (and PDF where the type needs no script: pageExportFormats), never PowerPoint or Word;
//   - no thumbnail (thumb.ts draws slides only; a page is never run to draw one).
// The artifact_docs row: `kind` has CHECK (slides, document, dashboard) and migrations never rebuild a table, so a page's
// row keeps kind 'document' with template 'page'; rowKind reads it back as 'page'. An older build sees a document whose
// template it does not have: no pages, no change (no_template), and its file does not parse there (bad_file).
import fs from 'node:fs'
import { brandTokens } from '@mycel/shared'
import type { AppContext } from '../context'
import { authorize } from '../policy/authorize'
import type { Principal } from '../policy/access'
import type { ArtifactTemplate, PageContent, PageType } from './model'

export const PAGE_TEMPLATE_ID = 'page'
/** the stored kind of a page's row (see the header) */
export const PAGE_ROW_KIND = 'document'

export const PAGE_TEMPLATE: ArtifactTemplate = {
  id: PAGE_TEMPLATE_ID,
  version: 1,
  kind: 'page',
  name: { en: 'Free-form', ko: '템플릿 없이', ja: 'テンプレートなし', zh: '无模板', es: 'Sin plantilla', id: 'Tanpa templat' },
  use: 'free-form, when no template fits (a diagram, an interactive page or calculator, a poster, code) or the user asks for no template, in any language. content: {type: html|react|svg|mermaid|markdown|code, source, language? (code only)}. Runs in a sandbox: no network; React may import only react, react-dom, lucide-react and recharts; Tailwind classes work',
  layouts: {},
}

/** The kind a row stands for: a page's row is stored as a document (see the header). */
export const rowKind = <K extends string>(row: { kind: K; template_id: string }): K | 'page' => (row.template_id === PAGE_TEMPLATE_ID ? 'page' : row.kind)

/** The download formats of a page, by type: HTML always; PDF only where the type is drawn without a script, through
 * the server's script-free print (markdown; svg; mermaid drawn on the server). React and html need their scripts: HTML
 * only. The seam for the export route (#1317, artifacts PR 9): its per-kind map calls this for kind `page`; until that
 * route is on the branch, the viewer offers HTML from the version it shows. */
export function pageExportFormats(type: PageType): ('html' | 'pdf')[] {
  return type === 'markdown' || type === 'svg' || type === 'mermaid' ? ['html', 'pdf'] : ['html']
}

/** a CSS value we put into the frame: colours and font stacks only, never a character that could end the declaration
 * or the style element */
const SAFE_VALUE = /^[#A-Za-z0-9 ,."'()%-]{1,300}$/

/** The brand kit's base for a page (§4.4): a few CSS custom properties (colours and the font stack), each value checked
 * to a safe character set. The page may use them (var(--brand)); nothing forces its layout. */
export function brandVars(fields: Parameters<typeof brandTokens>[0]): Record<string, string> {
  const tk = brandTokens(fields)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(tk.css)) if (/^--[a-z0-9-]{1,40}$/.test(k) && SAFE_VALUE.test(v)) out[k] = v
  return out
}

/** What a team path in a page's source becomes for a reader who cannot open it (the same placeholder as a template
 * artifact's masked picture, validate.ts HIDDEN_PICTURE: a dot folder is never a Drive file, so the frame loads nothing). */
export const HIDDEN_PATH = '.artifact-hidden/picture.png'
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A page's source for a reader through a grant (review of #1327; the rule of validate.ts maskPictures for template
 * artifacts): every team path in it that the reader cannot open themselves becomes HIDDEN_PATH, so no name from the
 * owner's folders reaches them through the viewer, its Download or a copy. It works by pattern (its limits are in the
 * decision, docs/decisions/20261209-artifacts-freeform.md). A team path is text that starts with one of the team root's
 * top-level folders (`tops`: users, projects, …), optionally after "/" or "./". It is found
 *   - in quotes ("…", '…', `…`: HTML attributes such as src and href, JS strings), spaces allowed;
 *   - in markdown image and link targets `](…)` and CSS `url(…)`, spaces allowed;
 *   - anywhere else as a plain token with at least two segments after the top folder (users/<name>/<file>: a bare
 *     "users/x" or "projects/count" is a person's name or code such as a division), never inside <script> and never
 *     in a react or code page (code: only the quoted and url() passes run there).
 * `keep(path)` is the reader's own read check on the path (%-escapes decoded). A token's query or hash part that holds
 * a team path is checked too. Anything refused (a file they cannot read, one that does not exist, a folder) is masked:
 * it fails closed.
 */
export function maskPageSource(source: string, tops: readonly string[], keep: (path: string) => boolean, type?: PageType): string {
  const names = tops.filter((t) => t && !t.startsWith('.')).map(reEsc)
  if (!names.length) return source
  const head = `(?:\\.?\\/)?(?:${names.join('|')})\\/`
  const inner = new RegExp(`${head}[^?#&=\\s"'\`()<>]*`, 'gu')
  const one = (raw: string) => {
    let p = raw.replace(/^\.?\//, '')
    try { p = decodeURIComponent(p) } catch { /* as written */ }
    return keep(p.replace(/\/+$/, ''))
  }
  const check = (raw: string) => {
    const at = raw.search(/[?#]/)
    if (at < 0) return one(raw)
    if (!one(raw.slice(0, at))) return false
    // a team path hidden after ? or # (users/erin/a.png#users/alice/HR/x.png): each one checked as well
    let rest = raw.slice(at + 1)
    try { rest = decodeURIComponent(rest) } catch { /* as written */ }
    for (const m of rest.matchAll(inner)) if (!one(m[0])) return false
    return true
  }
  const swap = (raw: string) => (check(raw) ? raw : HIDDEN_PATH)
  let out = source
  // quoted values, spaces allowed (one line)
  out = out.replace(new RegExp(`(["'\`])(${head}[^"'\`\\n]+?)\\1`, 'gu'), (_m, q: string, p: string) => `${q}${swap(p)}${q}`)
  // markdown targets and CSS url(), spaces allowed (one line)
  out = out.replace(new RegExp(`(\\]\\(\\s*<?)(${head}[^)>\\n]*)`, 'gu'), (_m, a: string, p: string) => `${a}${swap(p.trimEnd())}${p.slice(p.trimEnd().length)}`)
  out = out.replace(new RegExp(`(url\\(\\s*)(${head}[^)\\n]*)`, 'giu'), (_m, a: string, p: string) => `${a}${swap(p.trimEnd())}${p.slice(p.trimEnd().length)}`)
  if (type === 'react' || type === 'code') return out
  // plain tokens (two segments after the top folder), outside <script>; trailing punctuation (a sentence's ".", a
  // comment's "-->") stays outside the token
  const seg = `[^/\\s"'\`()<>\\[\\]{},;\\\\]`
  const plain = new RegExp(`(^|[^\\p{L}\\p{N}_./%])(${head}${seg}+\\/${seg}[^\\s"'\`()<>\\[\\]{},;\\\\]*)`, 'gu')
  const prose = (t: string) => t.replace(plain, (_m, b: string, p: string) => {
    const tail = /[-.,:;!?]+$/.exec(p)?.[0] ?? ''
    const core = p.slice(0, p.length - tail.length)
    return `${b}${swap(core)}${tail}`
  })
  return out.split(/(<script\b[^>]*>[\s\S]*?<\/script\s*>)/i).map((part, i) => (i % 2 ? part : prose(part))).join('')
}

/** The team root's top-level folders (where every team path starts). */
function teamTops(ctx: AppContext): string[] {
  try { return fs.readdirSync(ctx.files.fx.root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name) } catch { return ['users', 'projects'] }
}

/** A page's content as `reader` may see it through a grant: maskPageSource with their own read check (a file or a
 * folder they can open by the folder rules stays; anything else is masked). */
export function pageForReader(ctx: AppContext, reader: Principal, c: PageContent): PageContent {
  const keep = (p: string) => {
    if (!p) return false
    try { const r = authorize(ctx.files.fx, ctx.files.rules(), reader, p, 'read'); return !!r.exists } catch { return false }
  }
  return { ...c, source: maskPageSource(c.source, teamTops(ctx), keep, c.type) }
}
