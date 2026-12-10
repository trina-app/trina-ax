// Name rules for every path segment the tools accept (design tab 2, rule 6). Applied on all platforms so a
// team folder can move between macOS / Linux / Windows servers without becoming unsafe.
import { PRODUCT } from '@mycel/shared'
import { badSegment as newSegmentProblem, MAX_SEGMENT_BYTES } from '@mycel/shared/manifest/names'

// The rules themselves are in shared/src/manifest/names.ts, so the folder sync on a computer refuses the same names.
export { MAX_SEGMENT_BYTES }
export const MAX_PATH_CHARS = 1024
export const MAX_DEPTH = 64

/** Returns a reason string if `name` is not allowed as a path segment, else null. */
export function badSegment(name: string): string | null {
  return newSegmentProblem(name, PRODUCT.tmpPrefix)
}

/** Key used to detect siblings that differ only by case / Unicode normalization / width (in shared, so the desktop
 * app folds names the same way). */
export { foldKey } from '@mycel/shared/manifest/fold'

/** A path as the team folder's volume compares it: NFC, and lower case on a case-insensitive volume (macOS). Two
 * paths with the same key are one folder on disk (admin/folder-keep.ts compares shared/ and skills/ the same way). */
export const volumeKey = (p: string, caseInsensitive: boolean) => { const n = p.normalize('NFC'); return caseInsensitive ? n.toLowerCase() : n }

/** Names the tools never show and never accept (server temp files, the reserved system folder at root). */
export function hiddenEntry(name: string, depth: number): boolean {
  return name.startsWith(PRODUCT.tmpPrefix) || (depth === 0 && name === PRODUCT.systemDir)
}

/** A file name an AI follows as instructions (CLAUDE.md, AGENTS.md, GEMINI.md, SKILL.md; chat/turn.ts instructionLike
 * has the paths): a file that comes out of a zip or an email is never saved under it (tools/unzip.ts) */
export const instructionFileName = (name: string) => /^(CLAUDE|AGENTS|GEMINI|SKILL)\.md$/i.test(name)
