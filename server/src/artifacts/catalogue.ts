// The templates the artifact_doc tool offers (docs/design/artifacts.md §3.3, §4.1 `templates`). Built-in templates are
// code: each one registers here once at start (templates/index.ts: S1 and S3 since PR 4, then D1 and B1). While the
// catalogue is empty the tool is not offered (tool.ts `available`). Tests also register a minimal test-only template
// (tests/lib/artifact-test-template.ts). Phase 2's team templates (`team:<uuid>`, a table) are not registered here:
// team-templates.ts builds them from their built-in base and adds them to the text and the picker.
import type { z } from 'zod'
import { ASK_TEMPLATE_FREE, TEAM_TEMPLATE_PREFIX, type AskUserRequest, type Locale } from '@mycel/shared/api'
import { BASE_BLOCKS, type ArtifactKind, type ArtifactTemplate, type DocBlockType, type Layout, type Slot } from './model'

const templates = new Map<string, ArtifactTemplate>()

/** Add a template; one id once (a second version of a template replaces the first only through a new id@version
 * entry later: phase 1 keeps one version per id). */
export function registerArtifactTemplate(t: ArtifactTemplate): void {
  if (templates.has(t.id)) throw new Error(`artifact template ${t.id} registered twice`)
  // the display list is a 16:9 page: slides only; documents and dashboards print (model.ts PrintRenderer)
  if (t.engine && t.kind !== 'slides') throw new Error(`artifact template ${t.id}: only slides are laid out on the engine's display list`)
  if (t.print && t.kind === 'slides') throw new Error(`artifact template ${t.id}: slides are drawn by the engine, not printed`)
  if (t.kind !== 'document' && t.kind !== 'page' && !Object.keys(t.layouts).length) throw new Error(`artifact template ${t.id} has no layouts`)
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

/** One template's lines: its head, its order rules and its layouts (documents: its blocks). `team`: a team template's
 * head (team-templates.ts: its name quoted and cleaned, and the built-in template it is drawn by). */
export function catalogueEntryText(t: ArtifactTemplate, team?: { name: string; use: string; base: string }): string {
  const head = team ? `${t.id}@${t.version} (${t.kind}) ${team.name}, on ${team.base}: ${team.use}` : `${t.id}@${t.version} (${t.kind}) ${t.name.en} / ${t.name.ko}: ${t.use}`
  if (t.kind === 'page') return head
  if (t.kind === 'document') return `${head}\n${blocksLine(t)}`
  const order = t.order ? `\n  order: ${[t.order.first?.length ? `first ${t.order.first.join('/')}` : '', t.order.last?.length ? `last ${t.order.last.join('/')}` : '', t.order.max ? `at most ${t.order.max}` : ''].filter(Boolean).join(', ')}` : ''
  return `${head}${order}\n${Object.entries(t.layouts).map(([n, l]) => layoutLine(n, l)).join('\n')}`
}

/** The `templates` action's text: short, so it fits in a turn. The built-in templates; the team's are added by
 * team-templates.ts fullCatalogueText. */
export function catalogueText(kind?: ArtifactKind): string {
  const list = artifactTemplates(kind)
  if (!list.length) return kind ? `No ${kind} templates on this server yet.` : 'No templates on this server yet.'
  return list.map((t) => catalogueEntryText(t)).join('\n')
}

/** The template picker (docs/decisions/20261209-artifacts-template-picker.md; design §10.2): the AI's own ask_user card
 * whose options are template ids (two or more, each one in this catalogue, once) and at most a free-form option (value
 * ASK_TEMPLATE_FREE) gets each template's card, in the options' order, and the free-form option last, always with the
 * server's `freeLabel` (added when the AI left it out; the AI's own label is not kept), so the saved step, Slack's
 * buttons and the web card read the same. Anything else (a template id the server does not know, another value, several picks, a
 * card of several questions): null, the card stays as the AI wrote it. */
export function templatePicker(
  options: readonly { label: string; value: string }[] | undefined,
  locale: Locale,
  freeLabel: string,
  /** how an option's template is found: the built-ins, or (chat/tools.ts) also the team's that `create` may use
   * (team-templates.ts usableTemplate), whose cards say `team` */
  lookup: (id: string) => ArtifactTemplate | null = artifactTemplate,
): { options: { label: string; value: string }[]; templates: AskTemplateCard[] } | null {
  if (!options || options.length < 2 || options.length > 13) return null
  const seen = new Set<string>()
  const picked: ArtifactTemplate[] = []
  for (const o of options) {
    if (seen.has(o.value)) return null
    seen.add(o.value)
    if (o.value === ASK_TEMPLATE_FREE) continue
    const t = lookup(o.value)
    if (!t) return null
    // a free-form page is the picker's own "without a template" choice, never a card of its own
    if (t.kind === 'page') continue
    picked.push(t)
  }
  if (picked.length < 2) return null
  const nameOf = (t: ArtifactTemplate) => t.name[locale] ?? t.name.en
  return {
    options: [...picked.map((t) => ({ label: nameOf(t), value: t.id })), { label: freeLabel, value: ASK_TEMPLATE_FREE }],
    templates: picked.map((t) => ({ id: t.id, kind: t.kind as Exclude<ArtifactKind, 'page'>, name: nameOf(t).slice(0, 120), layouts: t.kind === 'document' ? [] : Object.keys(t.layouts).slice(0, 40), ...(t.id.startsWith(TEAM_TEMPLATE_PREFIX) ? { team: true } : {}) })),
  }
}
export type AskTemplateCard = NonNullable<z.infer<typeof AskUserRequest>['templates']>[number]
