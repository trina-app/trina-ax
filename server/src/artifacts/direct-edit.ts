// Direct text editing of a document artifact (docs/design/artifacts.md §11 phase 2; decision
// docs/decisions/20261214-artifacts-direct-edit.md). An editor turns the viewer into edit mode and types into the
// document's text fields; Save is one new version. Only text changes here:
//   the fields    headings, paragraphs, bullet items, a table's header cells, cells and caption, callouts (textFields).
//                 Everything else (block order, levels, charts, signatures, the special blocks of D2–D4) is listed in
//                 its place without fields and stays "ask the AI".
//   applying      applyTextEdits writes a value only at a path textFields lists for the base version: any other path
//                 (a block's type, a heading level, a chart's numbers, a new block) is refused, so structure never
//                 changes through this way in.
//   checking      the result goes through validate.ts validateArtifact with the person's own rights, the same as the
//                 AI's edits (schema, fit on the page, control and direction characters); the problems come back with
//                 their paths, which are the fields' paths, so the viewer shows each under its field.
//   saving        store.ts saveVersion, the team-files write path the AI uses: the file keeps its pin (the row follows
//                 the new inode), the folder rules or the edit grant decide who writes, and the version is marked
//                 `direct` (migration 376) with no request words and scope 'asker'.
//   the lock      edit-session.ts: the person's hold while they type (AI edits wait), and the Save takes the lock like a
//                 restore (withDirectSaveLock: refused while an AI edit runs).
//   the limits    as the AI's (§7.4): 10 saves per person per artifact per 10 minutes and 120 a day, counted from the
//                 saved versions; 30 tries a minute per person (a refused try lays the document out too).
import type { Database } from 'bun:sqlite'
import type { ArtifactDocTextBlock, ArtifactDocTextField, ArtifactDocTextProblem } from '@mycel/shared/api'
import { ToolError } from '../policy/errors'
import { ARTIFACT_EDIT } from './edit-session'
import type { DocumentContent } from './model'
import type { Problem } from './validate'

/** The most characters of each field (model.ts SHAPE.document: the same numbers, checked again there). */
const MAX = { heading: 120, para: 4000, bullet: 400, column: 60, cell: 200, caption: 120, callout: 600 } as const

/** The document's blocks with their text fields, in order. */
export function textFields(c: DocumentContent): ArtifactDocTextBlock[] {
  return c.blocks.map((b, i): ArtifactDocTextBlock => {
    const at = `blocks[${i}]`
    const f = (path: string, role: ArtifactDocTextField['role'], value: string, multiline = false): ArtifactDocTextField => ({ path, role, value, max: MAX[role], multiline })
    switch (b.t) {
      case 'heading': return { index: i, t: b.t, level: b.level, fields: [f(`${at}.text`, 'heading', b.text)] }
      case 'para': return { index: i, t: b.t, fields: [f(`${at}.text`, 'para', b.text, true)] }
      case 'callout': return { index: i, t: b.t, ...(b.tone ? { tone: b.tone } : {}), fields: [f(`${at}.text`, 'callout', b.text, true)] }
      case 'bullets': return { index: i, t: b.t, fields: b.items.map((v, k) => f(`${at}.items[${k}]`, 'bullet', v)) }
      case 'table': return {
        index: i, t: b.t, columns: b.columns.length,
        fields: [
          ...b.columns.map((v, k) => f(`${at}.columns[${k}]`, 'column', v)),
          ...b.rows.flatMap((r, ri) => r.map((v, k) => f(`${at}.rows[${ri}][${k}]`, 'cell', typeof v === 'number' ? String(v) : v))),
          ...(b.caption !== undefined ? [f(`${at}.caption`, 'caption', b.caption)] : []),
        ],
      }
      default: return { index: i, t: b.t, fields: [] }
    }
  })
}

const PATH = /^blocks\[(\d{1,4})\]\.(text|caption|items\[(\d{1,4})\]|columns\[(\d{1,4})\]|rows\[(\d{1,4})\]\[(\d{1,4})\])$/
/** A number typed into a cell that held a number stays a number ("1,200" or "12%" become text, which a cell takes too). */
const NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/

/** `content` with the typed values written at their paths. Every path must be a text field of `content`
 * (textFields); anything else throws ToolError 'bad_field' and nothing is changed. A value is written as typed
 * (validation trims it and checks it); a cell that held a number keeps a number when the text is one. */
export function applyTextEdits(content: DocumentContent, edits: readonly { path: string; value: string }[]): DocumentContent {
  const allowed = new Set(textFields(content).flatMap((b) => b.fields.map((f) => f.path)))
  const out = structuredClone(content)
  const bad = (path: string) => new ToolError(`not a text field you can change here: ${path.slice(0, 40)}`, 'bad_field')
  for (const e of edits) {
    if (!allowed.has(e.path)) throw bad(e.path)
    const m = PATH.exec(e.path)
    if (!m) throw bad(e.path)
    const b = out.blocks[Number(m[1])] as Record<string, unknown> & { t: string }
    if (m[2] === 'text' || m[2] === 'caption') b[m[2]] = e.value
    else if (m[3] !== undefined) (b.items as string[])[Number(m[3])] = e.value
    else if (m[4] !== undefined) (b.columns as string[])[Number(m[4])] = e.value
    else {
      const row = (b.rows as (string | number)[][])[Number(m[5])]!
      const k = Number(m[6])
      const v = e.value.trim()
      row[k] = typeof row[k] === 'number' && NUMBER.test(v) && Number.isFinite(Number(v)) ? Number(v) : e.value
    }
  }
  return out
}

/** A validation problem as the viewer shows it: a code it has words for (and the field's most characters). */
export function problemOf(p: Problem): ArtifactDocTextProblem {
  const long = /longer than (\d+) characters/.exec(p.message)
  const code: ArtifactDocTextProblem['code'] = p.message === 'empty' || /expected string to have >=1/i.test(p.message) ? 'empty'
    : long ? 'too_long'
    : /control or text-direction characters/.test(p.message) ? 'control'
    : /not fit/.test(p.message) ? 'fit'
    : 'other'
  return { path: p.path, code, ...(long ? { max: Number(long[1]) } : {}), message: p.message.slice(0, 300) }
}

// ---------------------------------------------------------------- limits

export const DIRECT_EDIT = {
  /** saves per person per artifact (the AI's: edit-session.ts ARTIFACT_EDIT.perPersonDoc) */
  perPersonDoc: ARTIFACT_EDIT.perPersonDoc,
  /** saves per person a day */
  perPersonDay: ARTIFACT_EDIT.perPersonDay,
  /** tries (saved or refused) per person a minute */
  triesPerMinute: 30,
} as const

/** Seconds until `userId` may save `docId` again, or null when they may now (the saved direct versions count). */
export function directSaveLimit(db: Database, userId: string, docId: string, now = Date.now()): { limit: 'person_doc' | 'person_day'; retryAfter: number } | null {
  const q = (sql: string, ...a: (string | number)[]) => db.query(sql).get(...a) as { at: string | null; n: number }
  const since = (ms: number) => new Date(now - ms).toISOString()
  const retry = (at: string | null, ms: number) => Math.max(1, Math.ceil(((at ? Date.parse(at) : now) + ms - now) / 1000))
  const pd = q('SELECT MIN(created_at) at, COUNT(*) n FROM artifact_doc_versions WHERE direct = 1 AND asked_by = ? AND doc_id = ? AND created_at > ?', userId, docId, since(DIRECT_EDIT.perPersonDoc.ms))
  if (pd.n >= DIRECT_EDIT.perPersonDoc.n) return { limit: 'person_doc', retryAfter: retry(pd.at, DIRECT_EDIT.perPersonDoc.ms) }
  const day = q('SELECT MIN(created_at) at, COUNT(*) n FROM artifact_doc_versions WHERE direct = 1 AND asked_by = ? AND created_at > ?', userId, since(86_400_000))
  if (day.n >= DIRECT_EDIT.perPersonDay) return { limit: 'person_day', retryAfter: retry(day.at, 86_400_000) }
  return null
}

const tries = new Map<string, number[]>()
/** One try by `userId`: the seconds to wait when they made DIRECT_EDIT.triesPerMinute in the last minute, else null. */
export function directTry(userId: string, now = Date.now()): number | null {
  const recent = (tries.get(userId) ?? []).filter((x) => now - x < 60_000)
  if (recent.length >= DIRECT_EDIT.triesPerMinute) return Math.max(1, Math.ceil((60_000 - (now - recent[0]!)) / 1000))
  recent.push(now)
  tries.set(userId, recent)
  if (tries.size > 10_000) for (const [k, ts] of tries) if (!ts.some((x) => now - x < 60_000)) tries.delete(k)
  return null
}
/** Tests only. */
export const resetDirectTries = () => tries.clear()
