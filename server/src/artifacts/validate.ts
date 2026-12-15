// Checking an artifact's content before anything is saved (docs/design/artifacts.md §3.3 "Validation", §4.2), in three
// steps; each step's problems go back to the AI as exact paths and reasons it can fix, and nothing is saved:
//   1. schema: the kind's shape and every slot against its layout (model.ts; an unknown slot or layout is an error),
//      plus the template's order rules and one chart or table a slide;
//   2. fit: every text with a box in its template is measured with the engine's fitter (engine/text.ts fitText, the
//      intro deck's rule: one size down at most, 10 % slack for a substitute font): "slides[3].slots.title: 31
//      characters do not fit 1 line (about 22 fit)"; then a slides template with a layout lays the content out and
//      adds what it could not place (engine/template.ts problems), and a document or dashboard template does the same
//      with its print layout (model.ts PrintRenderer problems);
//   3. grounding, with the rights of the person whose turn it is (§6.4: an editor's request checks the editor's reach,
//      never the creator's): every picture is a Drive file they can read now; numbers and names must come from material
//      they can read (`numbers`, a hook: see Grounding).
import { ROLES, fitText, perLine } from './engine/text'
import { ARTIFACT_MAX_BYTES, BASE_BLOCKS, LIMITS, SHAPE, boundSlotOf, stripServerMarks, layoutSchema, type ArtifactContent, type ArtifactTemplate, type DashboardContent, type DocumentContent, type ImageValue, type Layout, type SlidesContent, type Slot } from './model'

export interface Problem { path: string; message: string }
export type Stage = 'schema' | 'fit' | 'grounding'
export type Checked = { ok: true; content: ArtifactContent } | { ok: false; stage: Stage; problems: Problem[] }

/** What the grounding step may look at, as the person whose turn it is. */
export interface Grounding {
  /** a Drive file this person may read now (a regular file) */
  canRead(path: string): boolean
  /** Numbers and names in the content must appear in material this person can read (the intro deck's truth checks,
   * intro-deck/spec2.ts). TODO(artifacts PR 8, the edit session): wire the turn's read record (what this person's turn
   * read: files, chat attachments, the company profile) and check every number of a `number`, `table` and `chart` slot
   * against it. Until then the tool passes none and this step checks pictures only; the hook is called whenever it is
   * given (tests/unit/artifacts-validate.test.ts). */
  numbers?(content: ArtifactContent, kind: ArtifactTemplate['kind']): Problem[] | Promise<Problem[]>
}

const PICTURE = /\.(png|jpe?g|webp|gif)$/i
/** zod's path as the AI writes it: slides[3].slots.title (indexes from 0) */
export function pathText(p: readonly PropertyKey[]): string {
  return p.reduce<string>((s, k) => (typeof k === 'number' ? `${s}[${k}]` : s ? `${s}.${String(k)}` : String(k)), '') || '(content)'
}
const chars = (s: string) => [...s].length

function issues(e: { issues: { path: PropertyKey[]; message: string }[] }, at: PropertyKey[] = []): Problem[] {
  return e.issues.map((i) => ({ path: pathText([...at, ...i.path]), message: i.message }))
}

/** Step 1. */
export function checkSchema(t: ArtifactTemplate, raw: unknown): { content: ArtifactContent | null; problems: Problem[] } {
  const shape = SHAPE[t.kind].safeParse(raw)
  if (!shape.success) return { content: null, problems: issues(shape.error) }
  const problems: Problem[] = []
  const layoutOf = (name: string, at: PropertyKey[]): Layout | null => {
    const l = Object.hasOwn(t.layouts, name) ? t.layouts[name]! : null
    if (!l) problems.push({ path: pathText([...at, 'layout']), message: `unknown layout "${name}"; ${t.id} has ${Object.keys(t.layouts).join(', ')}` })
    return l
  }
  const checkSlots = (items: { layout: string; slots: Record<string, unknown> }[], key: 'slides' | 'tiles') => {
    items.forEach((it, i) => {
      const l = layoutOf(it.layout, [key, i])
      if (!l) return
      const r = layoutSchema(l).safeParse(it.slots)
      if (!r.success) problems.push(...issues(r.error, [key, i, 'slots']))
      else it.slots = r.data as Record<string, unknown>
    })
  }
  if (t.kind === 'slides') {
    const c = shape.data as SlidesContent
    checkSlots(c.slides, 'slides')
    const max = Math.min(t.order?.max ?? LIMITS.slides.max, LIMITS.slides.max)
    if (c.slides.length > max) problems.push({ path: 'slides', message: `${c.slides.length} slides, ${t.id} takes at most ${max}` })
    const first = t.order?.first, last = t.order?.last
    if (first?.length && !first.includes(c.slides[0]!.layout)) problems.push({ path: 'slides[0].layout', message: `the first slide is ${first.join(' or ')}` })
    if (last?.length && !last.includes(c.slides.at(-1)!.layout)) problems.push({ path: `slides[${c.slides.length - 1}].layout`, message: `the last slide is ${last.join(' or ')}` })
    // one chart or table a slide (§3.3)
    c.slides.forEach((s, i) => {
      const l = Object.hasOwn(t.layouts, s.layout) ? t.layouts[s.layout]! : null
      if (!l) return
      const heavy = Object.entries(l.slots).filter(([k, sl]) => (sl.t === 'chart' || sl.t === 'table') && s.slots[k] !== undefined)
      if (heavy.length > 1) problems.push({ path: `slides[${i}]`, message: `${heavy.length} charts or tables; one a slide (split it into two slides)` })
    })
  } else if (t.kind === 'document') {
    // the blocks this template takes and needs (model.ts ArtifactTemplate.blocks; D1: the base set)
    const c = shape.data as DocumentContent
    const allow = t.blocks?.allow ?? BASE_BLOCKS
    c.blocks.forEach((b, i) => { if (!allow.includes(b.t)) problems.push({ path: `blocks[${i}].t`, message: `${t.id} has no "${b.t}" block; it takes ${allow.join(', ')}` }) })
    for (const need of t.blocks?.require ?? []) if (!c.blocks.some((b) => b.t === need)) problems.push({ path: 'blocks', message: `${t.id} needs a "${need}" block` })
    const first = t.blocks?.first
    if (first && c.blocks[0]?.t !== first) problems.push({ path: 'blocks[0].t', message: `${t.id} starts with a "${first}" block` })
  } else if (t.kind === 'dashboard') {
    checkSlots((shape.data as DashboardContent).tiles, 'tiles')
    // a tile bound to a sheet: the slot it fills is one of its layout's number, chart or table slots (model.ts)
    ;(shape.data as DashboardContent).tiles.forEach((tile, i) => {
      const l = tile.bind && Object.hasOwn(t.layouts, tile.layout) ? t.layouts[tile.layout]! : null
      if (!l || !tile.bind) return
      const b = boundSlotOf(l, tile.bind)
      if (typeof b === 'string') problems.push({ path: `tiles[${i}].bind.slot`, message: b })
    })
    // a dashboard table holds up to 2,000 rows (§3.3): a tile's table slot may say less, never more
    ;(shape.data as DashboardContent).tiles.forEach((tile, i) => {
      for (const [k, v] of Object.entries(tile.slots)) {
        const rows = (v as { rows?: unknown[] } | null)?.rows
        if (Array.isArray(rows) && rows.length > LIMITS.dashboard.tableRows) problems.push({ path: `tiles[${i}].slots.${k}.rows`, message: `at most ${LIMITS.dashboard.tableRows} rows` })
      }
    })
  }
  return problems.length ? { content: null, problems } : { content: shape.data as ArtifactContent, problems: [] }
}

/** The slots of a slide or tile with their template slot. */
function* slotsOf(t: ArtifactTemplate, c: ArtifactContent): Generator<{ at: string; slot: Slot; value: unknown }> {
  const rows = t.kind === 'slides' ? (c as SlidesContent).slides.map((s, i) => ({ key: `slides[${i}]`, s })) : t.kind === 'dashboard' ? (c as DashboardContent).tiles.map((s, i) => ({ key: `tiles[${i}]`, s })) : []
  for (const { key, s } of rows) {
    const l = t.layouts[s.layout]
    if (!l) continue
    for (const [name, slot] of Object.entries(l.slots)) if (s.slots[name] !== undefined) yield { at: `${key}.slots.${name}`, slot, value: s.slots[name] }
  }
}

/** Step 2: every text with a box fits it. */
export function checkFit(t: ArtifactTemplate, c: ArtifactContent): Problem[] {
  const problems: Problem[] = []
  const fit = (at: string, text: string, slot: { role?: keyof typeof ROLES; w?: number; lines?: number }) => {
    if (!slot.role || !slot.w) return
    const role = ROLES[slot.role], lines = slot.lines ?? 1
    if (fitText(text, role, slot.w, lines)) return
    problems.push({ path: at, message: `${chars(text)} characters do not fit ${lines} line${lines > 1 ? 's' : ''} (about ${perLine(role, slot.w) * lines} fit): shorten it` })
  }
  for (const { at, slot, value } of slotsOf(t, c)) {
    if (slot.t === 'text' && typeof value === 'string') fit(at, value, slot)
    if (slot.t === 'bullets' && Array.isArray(value)) value.forEach((v, i) => typeof v === 'string' && fit(`${at}[${i}]`, v, slot))
  }
  return problems
}

/** Every picture of the content, with where it is. */
export function picturesOf(t: ArtifactTemplate, c: ArtifactContent): { at: string; path: string }[] {
  const out: { at: string; path: string }[] = []
  for (const { at, slot, value } of slotsOf(t, c)) if (slot.t === 'image') out.push({ at: `${at}.path`, path: (value as ImageValue).path })
  return out
}

/** A placeholder picture path: no file is there (a dot folder is never a Drive file), so the frame draws nothing */
export const HIDDEN_PICTURE = '.artifact-hidden/picture.png'
/** A copy of the content with every picture whose path `keep` refuses replaced by HIDDEN_PICTURE, its alt text dropped
 * too (a shared artifact's
 * pages for someone who cannot open its pictures themselves: artifacts/http.ts). */
export function maskPictures(t: ArtifactTemplate, c: ArtifactContent, keep: (path: string) => boolean): ArtifactContent {
  const out = structuredClone(c)
  const rows = t.kind === 'slides' ? (out as SlidesContent).slides : t.kind === 'dashboard' ? (out as DashboardContent).tiles : []
  for (const s of rows) {
    const l = t.layouts[s.layout]
    if (!l) continue
    for (const [name, slot] of Object.entries(l.slots)) {
      const v = s.slots[name] as ImageValue | undefined
      // the alt text goes with the path: it names the picture as much as its file does (review of #1487)
      if (slot.t === 'image' && v && typeof v.path === 'string' && !keep(v.path)) s.slots[name] = { path: HIDDEN_PICTURE }
    }
  }
  return out
}

/** Step 3. */
export async function checkGrounding(t: ArtifactTemplate, c: ArtifactContent, g: Grounding): Promise<Problem[]> {
  const problems: Problem[] = []
  for (const p of picturesOf(t, c)) {
    if (!PICTURE.test(p.path)) problems.push({ path: p.at, message: `"${p.path}" is not a picture (PNG, JPEG, WebP or GIF)` })
    else if (!g.canRead(p.path)) problems.push({ path: p.at, message: `no file you can read at "${p.path}": pictures are Drive files the person asking can open` })
  }
  if (g.numbers) problems.push(...await g.numbers(c, t.kind))
  return problems
}

/** All three steps, stopping at the first that has problems. `raw` is the content the AI sent. */
export async function validateArtifact(t: ArtifactTemplate, raw0: unknown, g: Grounding): Promise<Checked> {
  // the server's marks are its own (a stand-in chart's `hidden`): never taken from what was sent
  const raw = stripServerMarks(raw0)
  const s = checkSchema(t, raw)
  if (!s.content) return { ok: false, stage: 'schema', problems: s.problems }
  const size = Buffer.byteLength(JSON.stringify(s.content), 'utf8')
  if (size > ARTIFACT_MAX_BYTES) return { ok: false, stage: 'schema', problems: [{ path: '(content)', message: `${size} bytes of JSON, at most ${ARTIFACT_MAX_BYTES}` }] }
  const fit = checkFit(t, s.content)
  if (!fit.length && t.engine) fit.push(...t.engine.problems(t.engine.layout(s.content as SlidesContent)).map((p) => ({ path: p.path, message: p.reason })))
  // documents and dashboards: their own layout (pages, tables, charts, the dashboard's grid), as the slides' above
  if (!fit.length && t.print?.problems) fit.push(...t.print.problems(s.content).map((p) => ({ path: p.path, message: p.reason })))
  if (fit.length) return { ok: false, stage: 'fit', problems: fit }
  const ground = await checkGrounding(t, s.content, g)
  if (ground.length) return { ok: false, stage: 'grounding', problems: ground }
  return { ok: true, content: s.content }
}

/** The problems as the AI reads them: one per line, at most 40. */
export function problemsText(stage: Stage, problems: Problem[]): string {
  const head = stage === 'schema' ? 'The content does not match the template' : stage === 'fit' ? 'Some text does not fit its box' : 'Some content is not from what you can read'
  const shown = problems.slice(0, 40).map((p) => `- ${p.path}: ${p.message}`).join('\n')
  return `${head}. Nothing was saved. Fix every problem and send the call again:\n${shown}${problems.length > 40 ? `\n(${problems.length - 40} more)` : ''}`
}
