// Escalations of `ask` (docs/decisions/20261221-mcp-agent-ask.md): a question the gate sent to an admin. The owner and
// admins are told in the app (a notice with a link to Admin › Company agent); one of them allows it (the team's AI answers it
// as the person who asked, the same turn as an allowed ask) or refuses it. The question's text is kept only while it
// waits; an escalation nobody decided in 24 hours is refused (lazily, when the list is read or an ask is decided).
import type { AppContext } from '../../../context'
import type { Locale } from '@mycel/shared/api'
import type { CompanyAgentAskT } from '@mycel/shared/api'
import { audit } from '../../../admin/audit'
import { admins } from '../../../credentials/store'
import { onEscalated, startTurn, type AskRow } from './ask'

export const ESCALATION_TTL_MS = 24 * 3600_000
export const ADMIN_PAGE = '/admin/company-agent'
export const NOTICE_CODE = 'company_agent_ask'
const DECIDED_MAX = 50

const NOTICE: Record<Locale, string> = {
  en: 'A question from an AI app waits for an admin: allow or refuse it in Admin › Company agent.',
  ko: 'AI 앱에서 온 질문이 관리자 결정을 기다리고 있어요: 관리 › 회사 에이전트에서 허용하거나 거절해 주세요.',
  id: 'Ada pertanyaan dari aplikasi AI yang menunggu admin: izinkan atau tolak di Admin › Agen perusahaan.',
  ja: 'AIアプリからの質問が管理者の判断を待っています。管理 › 会社のエージェントで許可または拒否してください。',
  es: 'Una pregunta de una app de IA espera a un administrador: permítala o recházela en Administración › Agente de la empresa.',
  zh: '有一个来自AI应用的问题在等待管理员决定：请在管理 › 公司智能体中允许或拒绝。',
}

/** Tell the active owner and admins that an ask waits (never its text or who asked). */
export function notifyEscalation(ctx: AppContext, _askId: string): void {
  const people = admins(ctx.db)
  if (!people.length) return
  const loc = new Map((ctx.db.query(`SELECT id, locale FROM users WHERE id IN (${people.map(() => '?').join(',')})`).all(...people) as { id: string; locale: Locale | null }[]).map(u => [u.id, u.locale]))
  for (const id of people) {
    try { ctx.services.realtime.publish(id, { type: 'notice', data: { level: 'info', code: NOTICE_CODE, message: NOTICE[loc.get(id) ?? 'en'] ?? NOTICE.en, link: ADMIN_PAGE } }) } catch { /* the Admin page lists it anyway */ }
  }
}

let registered = false
/** Once per process: escalations from ask.ts tell the admins (routes/company-agent.ts calls it at start). */
export function registerEscalation(): void {
  if (registered) return
  registered = true
  onEscalated(notifyEscalation)
}

/** Escalations older than ESCALATION_TTL_MS are refused, their text dropped. Returns how many. */
export function expireEscalations(ctx: AppContext, now = Date.now()): number {
  return ctx.db.query("UPDATE mcp_agent_asks SET state = 'refused', reason = 'expired', question = NULL WHERE state = 'escalated' AND created_at < ?")
    .run(new Date(now - ESCALATION_TTL_MS).toISOString()).changes
}

type Listed = AskRow & { user_name: string | null }
const view = (r: Listed): CompanyAgentAskT => ({
  id: r.id, userId: r.user_id, userName: r.user_name ?? r.user_id, question: r.state === 'escalated' ? r.question : null, state: r.state,
  decision: r.decision, decidedBy: r.decided_by, reason: r.reason, confidence: r.confidence, createdAt: r.created_at,
})
const SELECT = 'SELECT a.*, u.name AS user_name FROM mcp_agent_asks a LEFT JOIN users u ON u.id = a.user_id'

export function waitingCount(ctx: AppContext, now = Date.now()): number {
  expireEscalations(ctx, now)
  return (ctx.db.query("SELECT COUNT(*) AS n FROM mcp_agent_asks WHERE state = 'escalated'").get() as { n: number }).n
}

/** The asks waiting for an admin (newest first), then the last 50 others, newest first. */
export function listAsks(ctx: AppContext, now = Date.now()): CompanyAgentAskT[] {
  expireEscalations(ctx, now)
  const waiting = ctx.db.query(`${SELECT} WHERE a.state = 'escalated' ORDER BY a.created_at DESC, a.id DESC`).all() as Listed[]
  const decided = ctx.db.query(`${SELECT} WHERE a.state <> 'escalated' ORDER BY a.created_at DESC, a.id DESC LIMIT ?`).all(DECIDED_MAX) as Listed[]
  return [...waiting, ...decided].map(view)
}

/**
 * An admin's decision on a waiting ask. null when it does not wait (any more): decided by another admin, expired,
 * never escalated, or unknown. Allow starts the person's turn (startTurn); refuse drops the question's text.
 */
export function decideAsk(ctx: AppContext, adminId: string, askId: string, allow: boolean, now = Date.now()): CompanyAgentAskT | null {
  expireEscalations(ctx, now)
  const at = new Date(now).toISOString()
  // one UPDATE that only an ask still waiting passes: two admins deciding at once, only one wins
  const changed = allow
    ? ctx.db.query("UPDATE mcp_agent_asks SET state = 'starting', admin_id = ?, admin_at = ? WHERE id = ? AND state = 'escalated'").run(adminId, at, askId).changes
    : ctx.db.query("UPDATE mcp_agent_asks SET state = 'refused', reason = 'admin', question = NULL, admin_id = ?, admin_at = ? WHERE id = ? AND state = 'escalated'").run(adminId, at, askId).changes
  if (!changed) return null
  const row = ctx.db.query('SELECT * FROM mcp_agent_asks WHERE id = ?').get(askId) as AskRow
  // the decision, never the question
  audit(ctx.db, { actor: adminId, action: 'remote_mcp.agent.decided', target: row.grant_id, detail: { ask: askId, allow, user: row.user_id } })
  if (allow) startTurn(ctx, row)
  return view(ctx.db.query(`${SELECT} WHERE a.id = ?`).get(askId) as Listed)
}
