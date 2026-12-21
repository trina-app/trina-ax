// The team's switch and rules for "AI apps may ask the team's AI" (docs/decisions/20261221-mcp-agent-ask.md). One JSON
// value in `settings` (key `companyAgent`), so the feature never touches the team settings' own schema and goes away
// with this folder. Off until an admin turns it on: while off, `ask` is not listed, the consent page offers no box and
// no decision model is called.
import type { Database } from 'bun:sqlite'
import { getSetting, setSetting } from '../../../admin/settings'
import { audit } from '../../../admin/audit'

export const AGENT_SETTING = 'companyAgent'

/** Layer 2 of the gate (gate.ts): 'off' none, 'log' it decides and is recorded but never blocks, 'enforce' it blocks. */
export type JevMode = 'off' | 'log' | 'enforce'

export interface AgentSettings {
  enabled: boolean
  /** questions a person may ask in one hour (layer 1) */
  quotaPerHour: number
  /** words or phrases that refuse a question outright, case ignored (layer 1) */
  blockedWords: string[]
  /** the team's policy in plain words, for the decision model (layer 2): what to refuse, escalate or route */
  policy: string
  jev: { mode: JevMode; threshold: number; model: string }
}

export const AGENT_DEFAULTS: AgentSettings = {
  enabled: false, quotaPerHour: 30, blockedWords: [], policy: '',
  jev: { mode: 'off', threshold: 0.7, model: 'jev-1.13.0' },
}
export const QUOTA_MAX = 1000, BLOCKED_MAX = 200, BLOCKED_WORD_MAX = 100, POLICY_MAX = 8000

const MODES: readonly JevMode[] = ['off', 'log', 'enforce']

/** The saved value read leniently: anything missing or malformed is the default (off). */
export function agentSettings(db: Database): AgentSettings {
  const v = getSetting<Partial<AgentSettings>>(db, AGENT_SETTING)
  if (!v || typeof v !== 'object') return structuredClone(AGENT_DEFAULTS)
  const jev: Partial<AgentSettings['jev']> = v.jev && typeof v.jev === 'object' ? v.jev : {}
  return {
    enabled: v.enabled === true,
    quotaPerHour: Number.isInteger(v.quotaPerHour) && v.quotaPerHour! >= 1 && v.quotaPerHour! <= QUOTA_MAX ? v.quotaPerHour! : AGENT_DEFAULTS.quotaPerHour,
    blockedWords: Array.isArray(v.blockedWords) ? v.blockedWords.filter((w): w is string => typeof w === 'string' && !!w.trim()).slice(0, BLOCKED_MAX) : [],
    policy: typeof v.policy === 'string' ? v.policy.slice(0, POLICY_MAX) : '',
    jev: {
      mode: MODES.includes(jev.mode as JevMode) ? jev.mode as JevMode : 'off',
      threshold: typeof jev.threshold === 'number' && jev.threshold >= 0 && jev.threshold <= 1 ? jev.threshold : AGENT_DEFAULTS.jev.threshold,
      model: typeof jev.model === 'string' && /^jev-[a-z0-9.-]{1,40}$/.test(jev.model) ? jev.model : AGENT_DEFAULTS.jev.model,
    },
  }
}

export const agentEnabled = (db: Database) => agentSettings(db).enabled

/** An admin's change (routes, Admin page). Values are checked by the route's schema; this keeps them in bounds again. */
export function updateAgentSettings(db: Database, patch: Partial<Omit<AgentSettings, 'jev'>> & { jev?: Partial<AgentSettings['jev']> }, actor: string | null): AgentSettings {
  const before = agentSettings(db)
  const words = patch.blockedWords?.map(w => w.trim().slice(0, BLOCKED_WORD_MAX)).filter(Boolean)
  const next: AgentSettings = {
    ...before, ...patch,
    blockedWords: words ? [...new Set(words)].slice(0, BLOCKED_MAX) : before.blockedWords,
    jev: { ...before.jev, ...(patch.jev ?? {}) },
  }
  setSetting(db, AGENT_SETTING, next)
  const after = agentSettings(db)
  // what changed, never the policy text or the words themselves
  audit(db, { actor, action: 'company_agent.settings', detail: {
    enabled: after.enabled, quotaPerHour: after.quotaPerHour, blockedWords: after.blockedWords.length,
    policyChars: after.policy.length, jevMode: after.jev.mode, jevThreshold: after.jev.threshold,
    ...(before.enabled !== after.enabled ? { switched: after.enabled ? 'on' : 'off' } : {}),
  } })
  return after
}
