// Layer 2 of the gate: a decision model, Jev by TypeSafe (docs/decisions/20261221-mcp-agent-ask.md). Jev is not a
// generative model: it answers typed questions about a "state" with a probability per option. We ask it one Choice
// question about an employee's question (allow / deny / escalate, and route:<skill> when the caller gives skill names)
// and read the chosen option and its probability. Only while an admin turned layer 2 on and saved a key (jev-key.ts):
// then the question's text, the asker's role and group names and the team's policy go to TypeSafe.
//
// API, as checked on 2026-12-21:
// Confirmed from the official docs (https://docs.typesafe.ai/introduction/quickstart.md,
// https://docs.typesafe.ai/primitives/choice.md, https://docs.typesafe.ai/confidence.md):
//   - POST https://api.typesafe.ai/v1/systemone, headers `Authorization: Bearer <key>`, `Content-Type: application/json`
//   - body { model, state, questions }: `state` a string or an object; `questions` an object keyed by our own ids, each
//     { type: 'choice', instructions, criteria: { <option name>: <description> } }
//   - answer { model, answers: { <id>: { type: 'choice', choice, probabilities: { <option>: p }, confidence } }, usage }
//     probabilities sum to 1; confidence 0..1 is how peaked the spread is. The docs advise acting on the chosen option's
//     probability rather than `confidence`, so JevOut.confidence is probabilities[choice] (confidence only without it).
// Guessed (not in the pages read): the model id format of a pinned version ("jev-1.13.0"; the quickstart uses
// "jev-latest" and answers "jev-1.14.0"), the error body shape (any non-2xx is just "no decision"), and that an object
// `state` with these field names reads well to the model.
//
// Never logged: the question, the policy, the key.
import type { AppContext } from '../../../context'
import type { Decision } from './gate'
import { readJevKey } from './jev-key'

export interface JevAsk {
  question: string; role: string; groups: string[]; policy: string; model: string
  /** team skill names the question may be routed to (an option route:<name> each); none: no routing */
  skills?: string[]
}
export interface JevOut { decision: Decision; confidence: number; route?: string }

export const JEV_URL = 'https://api.typesafe.ai/v1/systemone'
export const JEV_TIMEOUT_MS = 2000
export const QUESTION_ID = 'gate'
const ROUTE = 'route:'
/** at most this many skills offered as route options (more options flatten the distribution) */
export const ROUTE_MAX = 20

export interface JevRequest {
  model: string
  state: { question: string; asker_role: string; asker_groups: string[]; team_policy: string }
  questions: Record<string, { type: 'choice'; instructions: string; criteria: Record<string, string> }>
}

/** The request body (pure). */
export function jevRequest(a: JevAsk): JevRequest {
  const criteria: Record<string, string> = {
    allow: 'The team\'s AI may answer it as the employee: it fits the team policy and the employee\'s role.',
    deny: 'It must not be answered: the team policy forbids it or it asks for what this employee should not get.',
    escalate: 'Unclear or sensitive: an admin should read it before the team\'s AI answers.',
  }
  const skills = [...new Set((a.skills ?? []).map(s => s.trim()).filter(s => s && s.length <= 100))].slice(0, ROUTE_MAX)
  for (const s of skills) criteria[ROUTE + s] = `Allowed, and it is a task for the team skill "${s}".`
  return {
    model: a.model,
    state: { question: a.question, asker_role: a.role, asker_groups: a.groups, team_policy: a.policy || '(no written policy)' },
    questions: { [QUESTION_ID]: { type: 'choice', instructions: 'What should happen to this question from an employee\'s AI app?', criteria } },
  }
}

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null

/** The decision in an answer body (pure); null for anything we cannot read. `options`: the criteria we sent. */
export function jevAnswer(body: unknown, options: readonly string[]): JevOut | null {
  if (!body || typeof body !== 'object') return null
  const answers = (body as { answers?: unknown }).answers
  if (!answers || typeof answers !== 'object') return null
  const a = (answers as Record<string, unknown>)[QUESTION_ID] as { choice?: unknown; probabilities?: unknown; confidence?: unknown } | undefined
  if (!a || typeof a !== 'object' || typeof a.choice !== 'string' || !options.includes(a.choice)) return null
  const probs = a.probabilities && typeof a.probabilities === 'object' ? a.probabilities as Record<string, unknown> : {}
  const confidence = num(probs[a.choice]) ?? num(a.confidence)
  if (confidence === null) return null
  if (a.choice.startsWith(ROUTE)) return { decision: 'route', confidence, route: a.choice.slice(ROUTE.length) }
  if (a.choice === 'allow' || a.choice === 'deny' || a.choice === 'escalate') return { decision: a.choice, confidence }
  return null
}

/** null: no decision (no key saved, the service did not answer in time, an answer we cannot read). */
export async function jevDecide(ctx: AppContext, ask: JevAsk, signal?: AbortSignal, o: { fetch?: typeof fetch; timeoutMs?: number; key?: string | null } = {}): Promise<JevOut | null> {
  const key = o.key !== undefined ? o.key : readJevKey(ctx)
  if (!key || signal?.aborted) return null
  const req = jevRequest(ask)
  const timeout = AbortSignal.timeout(o.timeoutMs ?? JEV_TIMEOUT_MS)
  try {
    const res = await (o.fetch ?? fetch)(JEV_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(req),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error',
    })
    if (!res.ok) { ctx.log.warn('decision model answered an error', { status: res.status }); return null }
    return jevAnswer(await res.json(), Object.keys(req.questions[QUESTION_ID]!.criteria))
  } catch (e) {
    // the error's name only: a message could echo the request
    ctx.log.warn('decision model did not answer', { err: (e as Error)?.name ?? 'error' })
    return null
  }
}
