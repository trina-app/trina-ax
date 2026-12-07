// An AI-made file over an existing team file this chat never read (docs/decisions/20261207-ai-remake-replaces-unread-file.md):
// the remake replaces it in place, its old bytes kept as a version, as Claude Code writes a file. Before: placeProduced
// kept both ("quote (2).pdf") and the AI then asked to put the copy in the trash (12-03, v0.35.0: an HTML quote's PDF
// exported again; the AI reads the HTML, never the old PDF, and in a shared chat never another person's reads).
// One ask first when someone else wrote the file's current content (or nobody we know of); with nobody to ask (a
// scheduled run, a call outside a chat) both are kept, as before. Only the decision is here; placeProduced places.
import { koResolveMarks } from '@mycel/shared/ko-particle'
import type { Locale } from '@mycel/shared/api'
import { teamDefaultLocale } from '../admin/settings'
import type { AppContext } from '../context'
import type { ToolCtx } from '../files/service'
import { authorize } from '../policy/authorize'
import { ToolError } from '../policy/errors'
import { cardReason, refusal } from '../policy/refusal'
import { hashFile } from '../team-files/place'
import type { TeamFiles } from '../team-files/service'
import { inAnySkills } from '../skills/guard'
import { askConfirm } from './url-gate'

const t = (ko: string, en: string, id: string, ja: string, es: string, zh: string): Record<Locale, string> => ({ ko, en, id, ja, es, zh })
export const REPLACE_TEXT = {
  ask: t("'{file}'은(는) {who} 마지막으로 바꾼 파일이에요. AI가 이 파일을 새 버전으로 바꾸려고 해요. 지금 내용은 버전 기록에 남아요. 바꿀까요?", "'{file}' was last changed by {who}. The AI wants to replace it with a new version. Its current content stays in its version history. Replace it?", "'{file}' terakhir diubah oleh {who}. AI ingin menggantinya dengan versi baru. Isinya sekarang tetap ada di riwayat versi. Ganti?", "'{file}'を最後に変更したのは{who}です。AIがこのファイルを新しいバージョンに置き換えようとしています。今の内容はバージョン履歴に残ります。置き換えますか？", "'{file}' lo cambió por última vez {who}. La IA quiere reemplazarlo por una versión nueva. Su contenido actual queda en el historial de versiones. ¿Reemplazarlo?", "'{file}'最后由{who}修改。AI 想用新版本替换它。现在的内容会保留在版本历史中。要替换吗？"),
  /** {name}: the person who wrote the current content */
  who: t('{name}님이', '{name}', '{name}', '{name}さん', '{name}', '{name}'),
  someone: t('다른 사람이', 'someone else', 'orang lain', 'ほかの人', 'otra persona', '其他人'),
  yes: t('바꾸기', 'Replace', 'Ganti', '置き換える', 'Reemplazar', '替换'),
  no: t('바꾸지 않기', "Don't replace", 'Jangan ganti', '置き換えない', 'No reemplazar', '不替换'),
}

/** Who wrote the file's current content (its sha256), from the file events: null when nobody we know of did. */
export function lastWriterOf(ctx: AppContext, rel: string, sha: string): { id: string; name: string | null } | null {
  const row = ctx.db.query(`SELECT e.user_id AS id, u.name FROM file_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.path = ? AND e.sha256 = ? AND e.action IN ('create', 'update', 'upload', 'restore') ORDER BY e.id DESC LIMIT 1`).get(rel, sha) as { id: string | null; name: string | null } | null
  return row?.id ? { id: row.id, name: row.name } : null
}

/**
 * The sha256 of the existing file at `segs` that this save may replace although this chat never read it, or null
 * (no file there, a file the chat read: the usual path, or nobody to ask: both kept). `seen(rel)`: the read the
 * save relies on (placeProduced's rule per tool); a throw from it is left to placeProduced. Asks the person when
 * someone else wrote the current content; their no refuses the save (nothing saved).
 */
export async function replaceUnreadConsent(ctx: AppContext, files: TeamFiles, c: ToolCtx, segs: string[], seen: (rel: string) => string | undefined): Promise<string | null> {
  let now: ReturnType<typeof authorize>
  try { now = authorize(files.fx, files.rules(), c.user, segs.join('/'), 'write', { mustExist: false }) } catch { return null }
  if (!now.exists || !now.st?.isFile()) return null
  const rel = now.rel
  try { if (seen(rel) !== undefined) return null } catch { return null }
  let cur: string
  try { cur = await hashFile(now.abs) } catch { return null }
  // a skill's file: never replaced unread (the skill check does not cover every such save: no turn, a personal
  // skill); both kept, as before
  if (inAnySkills(rel)) return null
  // the person's own file: no card, also in their own scheduled run (it is theirs, and its old content is a version)
  const writer = lastWriterOf(ctx, rel, cur)
  if (writer?.id === c.user.id) return cur
  if (!c.person || c.person.unattended) return null
  const L = c.person.locale ?? teamDefaultLocale(ctx.db)
  const file = rel.split('/').pop() ?? rel
  const who = writer?.name ? REPLACE_TEXT.who[L].replace('{name}', () => writer.name!) : REPLACE_TEXT.someone[L]
  const question = koResolveMarks(REPLACE_TEXT.ask[L].replace('{file}', () => file).replace('{who}', () => who))
  const end = await askConfirm(c.person, question, REPLACE_TEXT.yes[L], REPLACE_TEXT.no[L])
  if (end === 'yes') return cur
  if (end === 'unattended') return null
  c.signal?.throwIfAborted()
  throw new ToolError(refusal({
    done: `Nothing was saved; ${rel} is unchanged.`,
    why: cardReason(end, { pressed: REPLACE_TEXT.no[L] }),
    next: 'ask the person whether to save the new file under another name, and do not save it again without their answer',
    names: [rel],
  }), 'declined')
}
