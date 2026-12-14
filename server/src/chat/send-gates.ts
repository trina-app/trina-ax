// The checks every turn a person starts passes before it is stored: their AI is on (a guest), their "block" budget is
// not used up, and the engine it runs on is the chat's or the team default when an admin switched it off (with the
// who-may-pick rule). The send, regenerate, edit and card-answer routes (routes/chats.ts) and the server's own
// continue after a restart (ChatRuntime.resumeCutOff, chat/restart-resume.ts) use the same functions, so a turn the
// server starts for a person can never pass where their own send would not.
import type { Effort, EngineId, Locale } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { budgetBlock } from '../admin/budgets'
import { engineOff, engineOn, turnEngine, type Person, type TurnEngine } from '../admin/engine-choice'
import { guestAiChoice, isGuest } from '../auth/guests'
import { fail } from '../http/errors'
import { tr } from './i18n'

/** A guest asks Trina only while their AI is on (a send, a regenerate, an edit, a card answer that starts the next
 * turn): refused before anything is stored. They still write to the people of a shared chat (chat/people-messages.ts). */
export function guestAiOff(ctx: AppContext, userId: string, locale: Locale): void {
  if (isGuest(ctx.db, userId) && guestAiChoice(ctx.db, userId).mode === 'none') fail('forbidden', tr('guestAiOff', locale), { params: { reason: 'guest_ai_off' } })
}

/** A used-up "block" budget of this person stops the turn before it is queued (tab 5 "사용 한도 도달"). */
export function checkBudget(ctx: AppContext, userId: string, locale: Locale): void {
  const b = budgetBlock(ctx.db, userId, locale)
  if (b) fail('budget_exceeded', b.message, { params: b.params })
}

/** The turn's engine and model: the chat's (or the team default when the admin switched it off); a choice in the
 * request only from people who may pick (admin/engine-choice.ts). */
export function pickEngine(ctx: AppContext, defaultModelFor: (e: EngineId) => string | null, person: Person, chat: { engine: string; model: string | null; effort?: string | null }, body: { engine?: EngineId; model?: string | null; effort?: Effort | null }, locale: Locale): TurnEngine {
  return turnEngine(ctx, person, chat, body, locale, defaultModelFor)
}

/** All three for a turn with no request of its own (the server's continue): throws the route's error when one fails.
 * Nobody watches it start, so an engine that is off as well (the chat's and the team default) refuses here instead of
 * failing in the chat: the person's 이어서 하기 stays. */
export function sendGates(ctx: AppContext, defaultModelFor: (e: EngineId) => string | null, person: Person, chat: { engine: string; model: string | null; effort?: string | null }, locale: Locale): TurnEngine {
  guestAiOff(ctx, person.id, locale)
  checkBudget(ctx, person.id, locale)
  const picked = pickEngine(ctx, defaultModelFor, person, chat, {}, locale)
  if (!engineOn(ctx, picked.engine)) engineOff(ctx, locale, person, picked.engine)
  return picked
}
