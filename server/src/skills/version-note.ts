// The "what changed" line of a skill version, drafted by the team's AI (docs/decisions/20261130-team-skill-edit-
// suggestions.md). There is no AI call outside a chat turn (chat/turn.ts), so the line IS a turn: one no-tools turn of
// the person who made the change, run like the file picks (onboarding/file-rank.ts runFilesTurn, its marking's material
// with `kind: 'skill-note'`): no tool at all, no team rules, skills, memories, project or attachments, the engine's
// small model, deleted once read. The material is the diff, inside <material> as data. The answer is one line; the
// server cleans it (one line, no Markdown, at most VERSION_NOTE_MAX) and writes it only while the version still has the
// line from the files (a person's own line always wins). No AI for this person now (their connection, their budget),
// a failure or a timeout: the line stays the changed files. Several saves in a row are one version and one turn (the
// draft waits NOTE_DELAY_MS after the last of them).
import type { Locale } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { getChatRuntime } from '../chat/runtime'
import { teamDefaultLocale } from '../admin/settings'
import { loadPrincipal } from '../policy/access'
import { runFilesTurn } from '../onboarding/file-rank'
import { fileDiffs, setNoteDrafter, VERSION_NOTE_MAX, versionTexts } from './versions'
import type { SkillNoteMaterial } from './version-note-prompt'
export { skillNoteSystemPrompt, type SkillNoteMaterial } from './version-note-prompt'

/** How long the draft waits after the last save of a version (a turn's several files, a person's quick saves). */
export const NOTE_DELAY_MS = 4000
/** The most of the diff the AI reads. */
export const NOTE_DIFF_MAX = 8000
/** The turn's limit; then the line stays the files. */
const NOTE_LIMIT_MS = 90_000

const ASK: Record<Locale, string> = {
  ko: '이 스킬 변경을 한 줄로 요약해 주세요.', en: 'Sum up this change to the skill in one line.', id: 'Ringkas perubahan skill ini dalam satu baris.',
  ja: 'このスキルの変更を一行でまとめてください。', es: 'Resume este cambio de la habilidad en una línea.', zh: '请用一句话概括这次技能修改。',
}
const TITLE: Record<Locale, string> = {
  ko: '스킬 변경 요약', en: 'Skill change summary', id: 'Ringkasan perubahan skill', ja: 'スキル変更の要約', es: 'Resumen del cambio de habilidad', zh: '技能修改摘要',
}

/** The answer as the line: its first non-empty line, Markdown marks and wrapping quotes off, at most VERSION_NOTE_MAX. */
export function cleanNote(text: string): string | null {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('```'))
  if (!line) return null
  const s = line.replace(/^[-*#>\s]+/, '').replace(/[*_`]+/g, '').replace(/^["'“”‘’「『](.*)["'“”‘’」』]$/, '$1').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()
  return s ? s.slice(0, VERSION_NOTE_MAX) : null
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

/** Draft the line of version `id` soon (again, when more saves joined it). */
export function draftSoon(ctx: AppContext, id: string, delayMs = NOTE_DELAY_MS): void {
  const t = timers.get(id)
  if (t) clearTimeout(t)
  const next = setTimeout(() => { timers.delete(id); void draftNote(ctx, id).catch((err) => ctx.log.warn('skill version note failed', { err: err instanceof Error ? err.message : String(err) })) }, delayMs)
  next.unref?.()
  timers.set(id, next)
}

/** The line of version `id` from the team's AI, written while the version's line is still the files'. Returns whether
 * it was written. `o.ask`: tests (the fake engine follows directives in the message). */
export async function draftNote(ctx: AppContext, id: string, o: { ask?: string; limitMs?: number } = {}): Promise<boolean> {
  const v = ctx.db.query('SELECT skill_path, number, actor_id, files, note_source FROM skill_versions WHERE id = ?').get(id) as { skill_path: string; number: number; actor_id: string | null; files: string; note_source: string } | null
  if (!v || v.note_source !== 'files' || !v.actor_id || v.number < 2) return false
  const prev = ctx.db.query('SELECT files FROM skill_versions WHERE skill_path = ? AND number = ?').get(v.skill_path, v.number - 1) as { files: string } | null
  if (!prev) return false
  const p = loadPrincipal(ctx.db, v.actor_id)
  if (!p || p.role === 'guest') return false
  let rt
  try { rt = getChatRuntime(ctx) } catch { return false }
  const diffs = fileDiffs(versionTexts(ctx.db, prev), versionTexts(ctx.db, v), JSON.parse(prev.files), JSON.parse(v.files))
  const diff = diffs.map((f) => `#### ${f.path} (${f.change})\n${f.diff ?? '(not text)'}`).join('\n\n').slice(0, NOTE_DIFF_MAX)
  if (!diff.trim()) return false
  const name = v.skill_path.endsWith('/SKILL.md') ? v.skill_path.split('/').slice(-2)[0]! : v.skill_path.split('/').pop()!.replace(/\.md$/i, '')
  const material: SkillNoteMaterial = { kind: 'skill-note', locale: teamDefaultLocale(ctx.db), name, diff }
  const ul = rt.userLocale(p.id)
  const r = await runFilesTurn(ctx, rt, { id: p.id, role: p.role }, material, ul, { ask: o.ask ?? ASK[ul], title: TITLE[ul], limitMs: o.limitMs ?? NOTE_LIMIT_MS, small: true })
  if (r.ai !== 'done') return false
  const note = cleanNote(r.content)
  if (!note) return false
  // only while nothing else wrote the line and the version still holds the same files
  const done = ctx.db.query("UPDATE skill_versions SET note = ?, note_source = 'ai' WHERE id = ? AND note_source = 'files' AND files = ?").run(note, id, v.files)
  return done.changes > 0
}

/** The versions' AI line on (called once from createContext, after trackSkillVersions). */
export function startVersionNotes(): void {
  // unit tests ask for the line themselves (draftNote): no turn starts behind another test's back
  if (process.env.NODE_ENV === 'test') return
  setNoteDrafter((ctx, id) => draftSoon(ctx, id))
}
