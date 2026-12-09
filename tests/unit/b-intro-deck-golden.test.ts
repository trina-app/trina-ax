// Golden outputs of the intro deck (docs/AGENTS/plan/20261209-0941-artifacts-template-engine.md): the deck moved onto
// the artifacts engine (server/src/artifacts/engine/) with no visible change, so the same decks must give the same
// display list, HTML preview, slide pages, PowerPoint bytes (with and without the embedded Pretendard) and typst
// source as before. The hashes are in the snapshot; a change to any output fails here and has to be explained in its
// PR (and the snapshot updated with it). Pure: no app, made-up companies only (tests/lib/intro-deck-golden.ts).
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { goldenCases, goldenHashes } from '../lib/intro-deck-golden'

// a PowerPoint file with drawn grounds (contours) takes a few seconds; the embedded fonts a few more
setDefaultTimeout(60_000)

describe('the intro deck draws the same bytes (golden)', () => {
  const cases = goldenCases()
  test('the cases lay out without problems', () => {
    for (const c of cases) expect(c.out.problems, c.name).toEqual([])
    expect(cases.length).toBe(14)
  })
  // the same deck gives the same display list whatever this process drew before (an icon group counter shared by the
  // process changed the v2 hashes in a CI shard where an earlier file drew decks: intro-deck/draw.ts Canvas.groupSeq)
  test('laid out again in the same process, a deck gives the same display list', () => {
    const again = goldenCases()
    for (const [i, c] of cases.entries()) expect(goldenHashes(again[i]!, { fonts: false }).display, c.name).toBe(goldenHashes(c, { fonts: false }).display)
  })
  for (const c of cases) {
    test(c.name, () => {
      // the fonts embedded in one case only: each embedding is a few MB of work
      const fonts = c.name === 'v2 ko paper'
      expect(goldenHashes(c, { fonts })).toMatchSnapshot()
    })
  }
})
