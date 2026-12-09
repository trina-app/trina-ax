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
import { brandTokens } from '@mycel/shared'
import type { ArtifactTemplate, PageType } from './model'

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
