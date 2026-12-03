// The "Est. cost" text (QA TC-3143, TC-3467): real usage never reads as a plain $0, in the tiles, the breakdown rows and
// the total row alike. A partly priced amount says so in plain words, never a cryptic "+?" (QA 12-03 gap-plus).
import { expect, test } from 'bun:test'
import { costParts, costText, costTile } from '../../src/lib/usage-cost'
import { DICTS } from '../../src/i18n'

const words = { noPrice: 'No price', unpriced: '+ some unpriced' }

test('an amount reads as dollars; an unknown part adds a plain-words note; nothing priced reads "No price", not $0', () => {
  expect(costText({ costUsd: 1.5, turns: 3 }, 'en', words)).toEqual({ value: '$1.50' })
  expect(costText({ costUsd: 1.5, turns: 3, unpricedTurns: 1 }, 'en', words)).toEqual({ value: '$1.50', note: '+ some unpriced' })
  expect(costText({ costUsd: 0, turns: 2, unpricedTurns: 2 }, 'en', words)).toEqual({ value: 'No price' })
  expect(costText({ costUsd: 0, turns: 0 }, 'en', words)).toEqual({ value: '$0.00' })
})

test('the tile note has a hover that says how many answers have no price', () => {
  const t = (k: string, p?: { n: number }) => (k === 'usage.unpriced' ? `${p?.n} unpriced` : k)
  expect(costTile({ costUsd: 1, turns: 3, unpricedTurns: 2 }, 'en', t)).toEqual({ value: '$1.00', note: 'usage.unpricedShort', noteTitle: '2 unpriced' })
  expect(costTile({ costUsd: 1, turns: 3 }, 'en', t)).toEqual({ value: '$1.00' })
})

test('no language shows the old "+?" marker', () => {
  for (const [lang, d] of Object.entries(DICTS)) {
    const v = (d as Record<string, string>)['usage.unpricedShort']
    expect(v, lang).toBeTruthy()
    expect(v, lang).not.toContain('?')
  }
})

test('breakdown rows and the total row use the same rule as the tile (TC-3467)', () => {
  // a person whose answers are all unpriced: "No price", never "$0.00 + some unpriced"
  expect(costParts({ costUsd: 0, turns: 4, unpricedTurns: 4 }, 'en')).toEqual({ noPrice: true })
  expect(costParts({ costUsd: 0.25, turns: 4, unpricedTurns: 1 }, 'en')).toEqual({ noPrice: false, usd: '$0.25', partial: true })
  expect(costParts({ costUsd: 2, turns: 4 }, 'en')).toEqual({ noPrice: false, usd: '$2.00', partial: false })
  expect(costParts({ costUsd: 0, turns: 0, unpricedTurns: 0 }, 'en')).toEqual({ noPrice: false, usd: '$0.00', partial: false })
  for (const a of [{ costUsd: 0, turns: 4, unpricedTurns: 4 }, { costUsd: 0.25, turns: 4, unpricedTurns: 1 }, { costUsd: 2, turns: 4 }]) {
    const p = costParts(a, 'en')
    expect(costText(a, 'en', words)).toEqual(p.noPrice ? { value: 'No price' } : p.partial ? { value: p.usd, note: words.unpriced } : { value: p.usd })
  }
})
