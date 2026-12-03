// The "Est. cost" text of a usage amount (Admin › Usage, Settings › Usage; QA TC-3143, TC-3467). Real usage never reads
// as a plain $0: an amount with no priced part says "No price", one with an unknown part gets a short plain-words marker
// after it ("+ some unpriced", usage.unpricedShort; it was a cryptic "+?" until QA 12-03) whose hover says how many
// answers have no price. The tiles, every breakdown row and the total row all go through costParts, so they cannot drift.
import type { Locale } from '@mycel/shared/api'
import { formatUsd } from './format'

type Amount = { costUsd: number; turns: number; unpricedTurns?: number }

/** nothing priced → noPrice; otherwise the dollar text and whether an unknown part follows it */
export type CostParts = { noPrice: true } | { noPrice: false; usd: string; partial: boolean }

export function costParts(a: Amount, locale: Locale): CostParts {
  if (a.unpricedTurns && a.costUsd <= 0) return { noPrice: true }
  return { noPrice: false, usd: formatUsd(a.costUsd, locale), partial: !!a.unpricedTurns }
}

/** The amount for a stat tile: `value` is the dollars (or "No price"); `note` is the plain-words unpriced marker when
 * part of it has no price, shown small under the amount. */
export function costText(a: Amount, locale: Locale, words: { noPrice: string; unpriced: string }): { value: string; note?: string } {
  const p = costParts(a, locale)
  if (p.noPrice) return { value: words.noPrice }
  return p.partial ? { value: p.usd, note: words.unpriced } : { value: p.usd }
}

type CostWords = 'usage.noPrice' | 'usage.unpricedShort' | 'usage.unpriced'

/** A stat tile's cost (StatCards item): the amount, and when part of it has no price the short marker with a hover that
 * says how many answers have no price. */
export function costTile(a: Amount, locale: Locale, t: (k: CostWords, p?: { n: number }) => string): { value: string; note?: string; noteTitle?: string } {
  const c = costText(a, locale, { noPrice: t('usage.noPrice'), unpriced: t('usage.unpricedShort') })
  return c.note ? { ...c, noteTitle: t('usage.unpriced', { n: a.unpricedTurns ?? 0 }) } : c
}
