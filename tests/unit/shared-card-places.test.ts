// The places on a shared-chat read card (chat/turn.ts cardPlaces): at most three in the question, then "외 N곳", and the
// whole list as a detail under it (QA 0.47.1-dev: about 20 project paths in one block).
import { describe, expect, test } from 'bun:test'
import { cardPlaces } from '../../server/src/chat/turn'

describe('cardPlaces', () => {
  test('up to three: all of them, no detail', () => {
    expect(cardPlaces(['A', 'B', 'C'], 'ko')).toEqual({ sources: 'A, B, C', details: [] })
    expect(cardPlaces(['A'], 'en')).toEqual({ sources: 'A', details: [] })
  })
  test('more: the first three and how many more; the whole list under it, folded after six', () => {
    const places = Array.from({ length: 20 }, (_, i) => `프로젝트 › p${i + 1}`)
    const ko = cardPlaces(places, 'ko')
    expect(ko.sources).toBe(`${places.slice(0, 3).join(', ')} 외 17곳`)
    expect(ko.details).toHaveLength(1)
    expect(ko.details[0]!.text.split('\n')).toEqual(places)
    expect(ko.details[0]!.collapsedAt).toBe(places.slice(0, 6).join('\n').length)
    expect(cardPlaces(['A', 'B', 'C', 'D'], 'en').sources).toBe('A, B, C and 1 more place')
    expect(cardPlaces(['A', 'B', 'C', 'D'], 'en').details[0]!.collapsedAt).toBeUndefined()
    for (const L of ['id', 'ja', 'es', 'zh'] as const) expect(cardPlaces(['A', 'B', 'C', 'D', 'E'], L).sources).toContain('2')
  })
})
