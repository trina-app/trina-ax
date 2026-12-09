// A template on the artifacts engine (docs/design/artifacts.md §3.3, §8; decision
// docs/decisions/20261209-artifacts-template-engine.md). A template owns its checked document and its layout: it lays
// the document out once into the display list (display.ts), with the fitter (text.ts) measuring every line. The
// engine owns the drawing: the HTML preview (html.ts), the PowerPoint file (pptx.ts) and the PDF's typst source
// (typst.ts, compiled by the caller in its isolation; pictures of pages: raster.ts) all draw that one list, so a
// template never writes markup, DrawingML or typst of its own.
//
// The intro deck (server/src/intro-deck/template.ts) is the first template. The templates of the artifacts design
// (S1–S3, D1–D4, B1–B2) come in later pull requests.
import type { Rendered } from './display'

/** The brand as the renderers will see it: colours already checked for contrast and the font family. This is the seam
 * for the team's brand kit (docs/design/artifacts.md §5: one function turns a brand_kits row into these), which a
 * later pull request fills; until then no caller passes tokens and a template draws as it always did. Colours are
 * "#rrggbb". */
export interface BrandTokens {
  /** the brand colour (--brand) */
  brand: string
  /** the second colour (--brand-2), derived from the first when the kit has none */
  brand2?: string
  /** text on light grounds (--ink) */
  ink?: string
  /** the light ground (--paper) */
  paper?: string
  /** hairlines (--line) */
  line?: string
  /** the type family (--font) */
  font?: string
}

export interface LayoutOptions {
  /** The brand to draw with (see BrandTokens). Absent: the template's own colours from its document. */
  tokens?: BrandTokens
}

/** What every template gives the engine. `Doc` is its checked document; `Out` its laid-out result, the pages the
 * renderers draw plus whatever else the template reports (problems, the slides that lost their pictures). */
export interface Template<Doc, Out extends Rendered = Rendered> {
  /** stable id ('intro-deck'; the design's 'S1', 'D1', … later) */
  id: string
  /** bumped on any change to the layout: an artifact keeps drawing with the version it was made with */
  version: number
  kind: 'slides' | 'document' | 'dashboard'
  /** The document as pages of the display list. Pure: the same document (and tokens) give the same list. */
  layout(doc: Doc, o?: LayoutOptions): Out
}
