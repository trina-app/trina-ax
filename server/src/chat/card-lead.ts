// A card the AI raises never shows alone (docs/decisions/20261201-card-never-alone.md). The owner: "왜 설명도 안 해 주고
// 카드만 띄우냐": an answer was only a connect card. When a card opens and the AI wrote nothing about it, the server
// writes one plain line in the chat's language (what is needed and what the card is for); when an answer that showed a
// card ends with nothing after it, one line with what became of the card. Every card kind (TurnRequest) has its line:
// CARD_LEAD is keyed by every kind, so a new kind does not typecheck until it has one.
import type { Locale, TurnRequest } from '@mycel/shared/api'
import { tr } from './i18n'

type Kind = TurnRequest['kind']
type Of<K extends Kind> = Extract<TurnRequest, { kind: K }>

/** one plain line per card kind, from the card's own name, host or origin; never a path, an id or a raw question */
export const CARD_LEAD: { [K in Kind]: (r: Of<K>, locale: Locale) => string } = {
  connect_service: (r, L) => tr(r.reconnect ? 'cardLeadReconnect' : 'cardLeadConnect', L, { name: r.name }),
  // a server check (save, send, share, delete, a connector's write) or the AI's own question
  ask_user: (r, L) => tr(r.origin === 'server' ? 'cardLeadConfirm' : 'cardLeadQuestion', L),
  browser_site: (r, L) => tr(r.chrome ? 'cardLeadChrome' : 'cardLeadSite', L, { host: r.host }),
  dev_env_site: (r, L) => tr('cardLeadDevSite', L, { host: (r.hosts?.length ? r.hosts : [r.host]).join(', ') }),
}

/** The line the server writes when `request` opens with no words of the AI about it. */
export function cardLead(request: TurnRequest, locale: Locale): string {
  return (CARD_LEAD[request.kind] as (r: TurnRequest, l: Locale) => string)(request, locale)
}

/** what became of the last card of an answer: still open in the call, waiting after the answer (or for the next
 * message), answered, closed by its time limit, closed when the answer ended */
export type CardOutcome = 'open' | 'waiting' | 'answered' | 'timeout' | 'ended'

/** The line at the end of an answer whose AI wrote nothing after its card. A card still open at the end closes with
 * the answer ('open' reads as 'ended'). */
export function cardEnd(outcome: CardOutcome, locale: Locale): string {
  switch (outcome) {
    case 'answered': return tr('cardEndAnswered', locale)
    case 'waiting': return tr('cardEndWaiting', locale)
    case 'timeout': return tr('cardEndTimeout', locale)
    case 'open':
    case 'ended': return tr('cardEndEnded', locale)
  }
}
