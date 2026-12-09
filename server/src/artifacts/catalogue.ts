// The templates the artifact_doc tool offers (docs/design/artifacts.md §3.3, §4.1 `templates`). Built-in templates are
// code: each one registers here once at start (templates/index.ts: S1 and S3 since PR 4, then D1 and B1). While the
// catalogue is empty the tool is not offered (tool.ts `available`). Tests also register a minimal test-only template
// (tests/lib/artifact-test-template.ts). Phase 2 adds team templates from a table.
import { BASE_BLOCKS, type ArtifactKind, type ArtifactTemplate, type DocBlockType, type Layout, type Slot } from './model'

const templates = new Map<string, ArtifactTemplate>()

/** Add a template; one id once (a second version of a template replaces the first only through a new id@version
 * entry later: phase 1 keeps one version per id). */
export function registerArtifactTemplate(t: ArtifactTemplate): void {
  if (templates.has(t.id)) throw new Error(`artifact template ${t.id} registered twice`)
  // the display list is a 16:9 page: slides only; documents and dashboards print (model.ts PrintRenderer)
  if (t.engine && t.kind !== 'slides') throw new Error(`artifact template ${t.id}: only slides are laid out on the engine's display list`)
  if (t.print && t.kind === 'slides') throw new Error(`artifact template ${t.id}: slides are drawn by the engine, not printed`)
  if (t.kind !== 'document' && !Object.keys(t.layouts).length) throw new Error(`artifact template ${t.id} has no layouts`)
  templates.set(t.id, t)
}
/** Tests only: take a template out again. */
export function unregisterArtifactTemplate(id: string): void { templates.delete(id) }

export const artifactTemplate = (id: string): ArtifactTemplate | null => templates.get(id) ?? null
export const artifactTemplates = (kind?: ArtifactKind): ArtifactTemplate[] => [...templates.values()].filter((t) => !kind || t.kind === kind)
export const hasArtifactTemplates = () => templates.size > 0

function slotLine(name: string, s: Slot): string {
  const opt = s.optional ? '?' : ''
  switch (s.t) {
    case 'text': return `${name}${opt}: text ≤ ${s.max} chars${s.lines && s.lines > 1 ? `, ≤ ${s.lines} lines` : ''}`
    case 'bullets': return `${name}${opt}: ${s.items[0]}–${s.items[1]} bullets ≤ ${s.max} chars`
    case 'number': return `${name}${opt}: number {value, label, delta?, unit?}`
    case 'table': return `${name}${opt}: table {columns, rows} ${s.cols[0]}–${s.cols[1]} cols × ${s.rows[0]}–${s.rows[1]} rows`
    case 'chart': return `${name}${opt}: chart {type: ${s.types.join('|')}, labels, series: [{name, values}]} ${s.series[1]} series × ${s.points[0]}–${s.points[1]} points`
    case 'image': return `${name}${opt}: image {path, alt?} (a Drive path you can read${s.from === 'brand' ? ', from the brand images' : ''})`
    case 'status': return `${name}${opt}: status ${s.values.join('|')}`
  }
}
/** a document block as the AI writes it */
const BLOCK_LINE: Record<DocBlockType, string> = {
  heading: 'heading {level 1-3, text}', para: 'para {text}', bullets: 'bullets {items}', table: 'table {columns, rows, caption?}',
  chart: 'chart {type, labels, series}', callout: 'callout {text, tone?}', signature: 'signature {names}', pagebreak: 'pagebreak',
  facts: 'facts {rows: [{label, value}]}', timeline: 'timeline {items: [{when, what, status?: on-track|at-risk|late|done}], caption?}',
  budget: 'budget {columns, rows, caption?, unit?} (number cells; the server adds the total row)', decisions: 'decisions {items}',
  actions: 'actions {items: [{task, owner, due, status: todo|doing|done|late}]}', steps: 'steps {items: [{text, note?, warn?}]}',
  raci: 'raci {roles, rows: [{task, cells: one of R|A|C|I|A/R|"" per role}]} (exactly one A a row)',
  revisions: 'revisions {items: [{version, date, author, change}]}',
}
function blocksLine(t: ArtifactTemplate): string {
  const allow = t.blocks?.allow ?? BASE_BLOCKS
  const rules = [t.blocks?.first ? `first ${t.blocks.first}` : '', t.blocks?.require?.length ? `needs ${t.blocks.require.join(', ')}` : ''].filter(Boolean)
  return `  blocks: ${allow.map((b) => BLOCK_LINE[b]).join(', ')}${rules.length ? `\n  rules: ${rules.join('; ')}` : ''}`
}
const layoutLine = (name: string, l: Layout) => `  - ${name}: ${Object.entries(l.slots).map(([k, s]) => slotLine(k, s)).join('; ')}`

/** The `templates` action's text: short, so it fits in a turn. */
export function catalogueText(kind?: ArtifactKind): string {
  const list = artifactTemplates(kind)
  if (!list.length) return kind ? `No ${kind} templates on this server yet.` : 'No templates on this server yet.'
  return list.map((t) => {
    const head = `${t.id}@${t.version} (${t.kind}) ${t.name.en} / ${t.name.ko}: ${t.use}`
    if (t.kind === 'document') return `${head}\n${blocksLine(t)}`
    const order = t.order ? `\n  order: ${[t.order.first?.length ? `first ${t.order.first.join('/')}` : '', t.order.last?.length ? `last ${t.order.last.join('/')}` : '', t.order.max ? `at most ${t.order.max}` : ''].filter(Boolean).join(', ')}` : ''
    return `${head}${order}\n${Object.entries(t.layouts).map(([n, l]) => layoutLine(n, l)).join('\n')}`
  }).join('\n')
}
