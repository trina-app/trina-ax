// The intro deck as a template on the artifacts engine (decision docs/decisions/20261209-artifacts-template-engine.md):
// round 1's document (layout.ts) or round 2's (`v: 2`, layout2.ts) laid out into the engine's display list, which the
// engine draws as the preview, the PowerPoint file and the PDF. The deck's colours come from its own document (the
// brand colour and the theme, look.ts and theme.ts); brand kit tokens are not used by the deck yet.
import type { Template } from '../artifacts/engine/template'
import { layoutDeck, type DeckDoc, type DeckOut } from './layout'
import { layoutDeck2, type DeckDoc2 } from './layout2'

export const introDeckTemplate: Template<DeckDoc | DeckDoc2, DeckOut> = {
  id: 'intro-deck',
  version: 2,
  kind: 'slides',
  layout: (doc) => ('v' in doc && doc.v === 2 ? layoutDeck2(doc) : layoutDeck(doc as DeckDoc)),
  // the deck's own checks stay as they are (build.ts reads DeckOut.problems, sentences that name the slide): here
  // under the contract's shape, for a caller that takes any template
  problems: (out) => out.problems.map((reason) => ({ path: 'deck', reason })),
}
