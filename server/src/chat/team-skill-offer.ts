// "Suggest to team" under a skill the AI kept on its own (docs/decisions/20261229-team-skill-offer.md). The AI marks a
// personal skill team-worthy with `team: suggest` in its header (skills/personal-guard.ts takeTeamMark takes it out of
// the file); the server, not the AI's words, decides here whether the step offers it: once per skill and person, never
// for a guest, only where the person could send it (a skills folder they can see, room under the waiting limit), not
// when they already sent this skill and not when a team or group skill of that name already has the same steps. The
// press opens the existing "Suggest as skill" dialog (web), so the person reads what goes before any reviewer does; the
// suggestion goes through skills/suggestions.ts createSuggestion (or its "Suggest as an edit") as from Drive.
// After the press (sent) or a close (dismissed) the step records it (setTeamOffer): the line does not come back.
import { CONTRIBUTE_LIMITS, type Step } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { audit } from '../admin/audit'
import { loadPrincipal } from '../policy/access'
import { isGuestUser } from '../credentials/guest-ai'
import { visibleSkillFolders } from '../skills/managers'
import { checkSkill, listSkills, listTeamSkills, skillNameNFC } from './skills'
import type { ChatRuntime } from './runtime'
import { publicStep, type StoredStep } from './store'
import { stepToOthers } from './turn'

const sameSteps = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()
const nameKey = (n: string) => skillNameNFC(n).trim().toLowerCase()

/** Does the step of this save offer "Suggest to team"? `s.text` is the skill as saved. Reads only: recordTeamOffer
 * marks it made once it is on the step. */
export function teamOfferFor(ctx: AppContext, userId: string, s: { rel: string; name: string; text: string }): boolean {
  try {
    const p = loadPrincipal(ctx.db, userId)
    if (!p || p.role === 'guest' || isGuestUser(ctx.db, userId)) return false
    const db = ctx.db
    if (db.query("SELECT 1 FROM audit_log WHERE actor_id = ? AND action = 'skill.team_offer' AND target = ? LIMIT 1").get(userId, s.rel)) return false
    // this skill already sent from Drive (waiting or registered)
    if (db.query("SELECT 1 FROM skill_suggestions WHERE suggester_id = ? AND source_kind = 'file' AND source_ref = ? AND status IN ('pending', 'approved') LIMIT 1").get(userId, s.rel)) return false
    // the send would be refused: the waiting limit (suggestions.ts openLimit), or no skills folder to send it to
    if ((db.query("SELECT COUNT(*) AS n FROM skill_suggestions WHERE suggester_id = ? AND status = 'pending'").get(userId) as { n: number }).n >= CONTRIBUTE_LIMITS.open) return false
    if (!visibleSkillFolders(ctx, p).length) return false
    // a team or group skill of that name with the same steps: the team has it already. Other steps: offered, and the
    // dialog sends it as an edit to that skill (docs/decisions/20261130-team-skill-edit-suggestions.md)
    const c = checkSkill(s.text, s.rel)
    const body = c.ok ? c.body : s.text
    const shared = [...listTeamSkills(ctx.files, p), ...listSkills(ctx.files, p).filter((x) => x.group)]
    if (shared.some((x) => nameKey(x.name) === nameKey(s.name) && sameSteps(x.body, body))) return false
    return true
  } catch (err) {
    // the offer is extra: the save itself already happened
    ctx.log.warn('team skill offer check failed', { err: err instanceof Error ? err.message : String(err) })
    return false
  }
}

/** The offer is on the step: the same skill is never offered to this person again (a later fix included, whatever they
 * did with this one). Keyed on the skill's path: one saved again under another folder name is another skill. */
export function recordTeamOffer(ctx: AppContext, userId: string, rel: string, turnId: string): void {
  audit(ctx.db, { actor: userId, action: 'skill.team_offer', target: rel, detail: { turnId } })
}

/** The person sent the offered skill (`sent`) or closed the line (`dismissed`): recorded on step `stepId` of answer
 * `messageId` (the route checked the chat and that `userId` asked it). Only a step whose offer is still open changes.
 * Returns whether it did. */
export function setTeamOffer(rt: ChatRuntime, userId: string, messageId: string, stepId: string, outcome: 'sent' | 'dismissed'): boolean {
  const row = rt.db.query('SELECT chat_id, steps FROM messages WHERE id = ?').get(messageId) as { chat_id: string; steps: string | null } | null
  if (!row?.steps) return false
  let steps: StoredStep[]
  try { steps = JSON.parse(row.steps) as StoredStep[] } catch { return false }
  if (!Array.isArray(steps)) return false
  const st = steps.find((x) => x && x.id === stepId)
  if (!st?.skill || st.skill.teamOffer !== 'open') return false
  st.skill.teamOffer = outcome
  rt.db.query('UPDATE messages SET steps = ? WHERE id = ?').run(JSON.stringify(steps), messageId)
  const step: Step = st.sv ? { ...publicStep(st), label: st.sv.label } : { ...st }
  rt.hub.publish(userId, { type: 'message.step', data: { chatId: row.chat_id, messageId, step } })
  stepToOthers(rt, row.chat_id, messageId, userId, st)
  return true
}
