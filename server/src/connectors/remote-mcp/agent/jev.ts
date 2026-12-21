// Layer 2 of the gate: a decision model (Jev by TypeSafe). Placeholder until its client is written: no key, no call.
import type { AppContext } from '../../../context'
import type { Decision } from './gate'

export interface JevAsk { question: string; role: string; groups: string[]; policy: string; model: string }
export interface JevOut { decision: Decision; confidence: number; route?: string }

/** null: no decision (no key saved, the service did not answer, an answer we cannot read). */
export async function jevDecide(_ctx: AppContext, _ask: JevAsk, _signal?: AbortSignal): Promise<JevOut | null> {
  return null
}
