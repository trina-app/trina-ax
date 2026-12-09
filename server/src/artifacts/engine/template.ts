// A template on the artifacts engine (docs/design/artifacts.md §3.3, §8; decision
// docs/decisions/20261209-artifacts-template-engine.md). A template owns its checked document and its layout: it lays
// the document out once into the display list (display.ts), with the fitter (text.ts) measuring every line. The
// engine owns the drawing: the HTML preview (html.ts), the PowerPoint file (pptx.ts) and the PDF's typst source
// (typst.ts, compiled by the caller in its isolation; pictures of pages: raster.ts) all draw that one list, so a
// template never writes markup, DrawingML or typst of its own.
//
// The intro deck (server/src/intro-deck/template.ts) is the first template. The templates of the artifacts design
// (S1–S3, D1–D4, B1–B2) come in later pull requests.
import type { PicInfo, Rendered } from './display'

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
  /** the type family (--font): a brand kit font id (shared/src/brand-tokens.ts BRAND_FONTS) */
  font?: string
  /** the logo, a team path (the brand kit's upload or the team icon) */
  logo?: string
  /** the logo picture's size (a layout is pure: it reads no file), given with `logo` */
  logoInfo?: PicInfo
  /** the footer line and its marks (page numbers, the confidentiality mark "대외비") */
  footer?: { text: string; pageNumbers: boolean; confidential: boolean }
  /** the look the brand kit resolved ('auto' already decided) */
  theme?: 'paper' | 'ink' | 'brand'
}

/** A problem a template found while laying content out (an overflow the slot limits did not catch, a picture that
 * cannot fill its frame), for the artifact_doc repair loop (docs/design/artifacts.md §4.2): `path` as the AI writes it
 * ("slides[3].slots.title"), `reason` what to change. */
export interface LayoutProblem { path: string; reason: string }

export interface LayoutOptions {
  /** The brand to draw with (see BrandTokens). Absent: the template's own colours from its document. */
  tokens?: BrandTokens
}

/** What every template gives the engine. `Doc` is its checked document; `Out` its laid-out result, the pages the
 * renderers draw plus whatever else the template reports (the slides that lost their pictures).
 * Slides only: the display list is a fixed 1920 × 1080 page. Documents and dashboards are not drawn on it (§8: a
 * browser print with Paged.js, and DOCX); their renderer is a separate seam (artifacts/model.ts PrintRenderer). The
 * template's catalogue facts (names, layouts and their slots, order) are in artifacts/model.ts ArtifactTemplate, which
 * holds this as its `engine`. */
export interface Template<Doc, Out extends Rendered = Rendered> {
  /** stable id ('intro-deck'; the design's 'S1', … later) */
  id: string
  /** bumped on any change to the layout: an artifact keeps drawing with the version it was made with */
  version: number
  kind: 'slides'
  /** The document as pages of the display list. Pure: the same document (and tokens) give the same list. */
  layout(doc: Doc, o?: LayoutOptions): Out
  /** What the layout could not place, with exact paths (empty: all placed). */
  problems(out: Out): LayoutProblem[]
}
