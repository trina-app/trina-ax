// The gate in front of `ask` (docs/decisions/20261221-mcp-agent-ask.md). Layer 1: fixed rules, no model, instant. Layer 2:
// a decision model (jev.ts) that reads the question, who asks and the team's policy and answers allow, deny, escalate
// or route. The gate adds to the permissions, it never replaces them: an allowed question still runs as the person,
// with only their folders, connections and cards.
import type { AppContext } from '../../../context'
import type { Locale } from '@mycel/shared/api'
import { budgetBlock } from '../../../admin/budgets'
import { agentSettings, type AgentSettings } from './settings'
import { jevDecide, type JevAsk } from './jev'

export type Decision = 'allow' | 'deny' | 'escalate' | 'route'
export interface GateResult {
  decision: Decision
  /** who decided: 'rules' (layer 1), 'jev' (layer 2), 'fallback' (layer 2 unavailable: fail closed), 'admin' */
  by: 'rules' | 'jev' | 'fallback' | 'admin'
  /** a short code (quota, blocked_word, budget, policy, low_confidence, jev_unavailable, …) */
  reason: string
  /** for the person: why, in a sentence (deny and escalate) */
  message?: string
  /** route: the skill the turn is told to use */
  route?: string
  confidence?: number
  /** layer 2 in log-only mode: what it would have decided (recorded, never acted on) */
  logged?: Decision
}

export interface GateInput {
  userId: string
  role: string
  groups: string[]
  question: string
  locale: Locale
  /** the skills the person can use, read only when layer 2 runs (each one becomes a route option) */
  skills?: () => string[]
}

const HOUR = 3600_000
const safeSkills = (q: GateInput): string[] => { try { return q.skills?.() ?? [] } catch { return [] } }

/** Layer 1. null: the question passes to layer 2. */
export function rules(ctx: AppContext, s: AgentSettings, q: GateInput, now = Date.now()): GateResult | null {
  const asked = (ctx.db.query('SELECT COUNT(*) AS n FROM mcp_agent_asks WHERE user_id = ? AND created_at > ?').get(q.userId, new Date(now - HOUR).toISOString()) as { n: number }).n
  if (asked >= s.quotaPerHour) return { decision: 'deny', by: 'rules', reason: 'quota', message: `You asked the team's AI ${asked} times in the last hour, the most this team allows (${s.quotaPerHour}). Try again later.` }
  const text = q.question.toLocaleLowerCase()
  if (s.blockedWords.some(w => text.includes(w.toLocaleLowerCase()))) return { decision: 'deny', by: 'rules', reason: 'blocked_word', message: 'The team does not let AI apps ask the team\'s AI about this. Ask in the Trina app or ask an admin.' }
  const block = budgetBlock(ctx.db, q.userId, q.locale, new Date(now))
  if (block) return { decision: 'deny', by: 'rules', reason: 'budget', message: block.message }
  return null
}

/** The whole gate: layer 1, then layer 2 as the team set it (off, log only, enforce). Layer 2 failing or unsure never
 * lets a question through in enforce mode: it is escalated to an admin. */
export async function decide(ctx: AppContext, q: GateInput, signal?: AbortSignal): Promise<GateResult> {
  const s = agentSettings(ctx.db)
  const fixed = rules(ctx, s, q)
  if (fixed) return fixed
  if (s.jev.mode === 'off') return { decision: 'allow', by: 'rules', reason: 'rules_passed' }
  const ask: JevAsk = { question: q.question, role: q.role, groups: q.groups, policy: s.policy, model: s.jev.model, skills: safeSkills(q) }
  let out: Awaited<ReturnType<typeof jevDecide>> = null
  try { out = await jevDecide(ctx, ask, signal) } catch { out = null }
  if (s.jev.mode === 'log') return { decision: 'allow', by: 'rules', reason: out ? 'logged' : 'jev_unavailable', ...(out ? { logged: out.decision, confidence: out.confidence } : {}) }
  if (!out) return { decision: 'escalate', by: 'fallback', reason: 'jev_unavailable', message: 'The team\'s check could not decide right now, so an admin will look at this question.' }
  if (out.decision !== 'deny' && out.confidence < s.jev.threshold) return { decision: 'escalate', by: 'jev', reason: 'low_confidence', confidence: out.confidence, message: 'An admin will look at this question before the team\'s AI answers it.' }
  if (out.decision === 'deny') return { decision: 'deny', by: 'jev', reason: 'policy', confidence: out.confidence, message: 'The team\'s policy does not let AI apps ask the team\'s AI this. Ask in the Trina app or ask an admin.' }
  if (out.decision === 'escalate') return { decision: 'escalate', by: 'jev', reason: 'policy', confidence: out.confidence, message: 'An admin will look at this question before the team\'s AI answers it.' }
  if (out.decision === 'route' && out.route) return { decision: 'route', by: 'jev', reason: 'policy', confidence: out.confidence, route: out.route }
  return { decision: 'allow', by: 'jev', reason: 'policy', confidence: out.confidence }
}
