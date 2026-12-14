// Brand colour rules of the promo video templates (docs/DECISIONS.md "V"), the card news' rule by ratio carried over:
// text on a brand-coloured area is white or near-black, whichever reaches 4.5:1 (the higher one when neither does); the
// brand colour used as text on paper is darkened, hue kept, until it reaches 4.5:1; used as light on the dark style it
// is lightened until it reaches 4.5:1 there. A colour is only ever "#rrggbb" here (the server checked it).

// The functions live in shared/src/colour.ts (moved unchanged, review of #1307) so the brand kit's tokens use the same
// maths; this module keeps its name for the deck's and the video's imports.
export { contrast, INK, isGrey, isHex, lightenToContrast, luminance, mix, onColor, towardContrast, WHITE } from '@mycel/shared/colour'
