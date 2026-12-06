// The name rules for a name that is made now (a new file or folder): every path segment the team files accept and
// every name the folder sync takes in. Moved here from the server (server/src/policy/names.ts badSegment uses it), so
// the server, the folder sync's walk on a computer and its receive refuse the same names on every OS: a Mac user's
// `q?.txt` or `notes.` is left out and listed on the computer instead of stopping the send (Windows QA W4).
//
// Not part of the exclusion table (exclude.ts judgePath): judgePath also checks the team's history (the repo's trees,
// the team folder's state, restore points), and a name made before a rule existed (`What is RAG?.md`) must stay in
// history and keep working there. These rules apply only where a name comes in: a send, a walk of a computer's folder,
// a write on a computer.
//
// This file must load in Bun and in Node or Electron: no imports but ./*.ts, no Bun globals.

// control chars, DEL, C1 controls
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/
// bidi overrides/isolates/marks, zero-width chars, BOM, soft hyphen, word joiner, interlinear annotations,
// Hangul fillers and other default-ignorables that render as nothing
const INVISIBLE = /[\u{ad}\u{34f}\u{61c}\u{115f}\u{1160}\u{17b4}\u{17b5}\u{180b}-\u{180f}\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2060}-\u{206f}\u{3164}\u{fe00}-\u{fe0f}\u{feff}\u{ffa0}\u{fff0}-\u{fffb}]|[\u{e0000}-\u{e0fff}]/u
// look-alike path separators: fullwidth solidus/reverse solidus, division slash, fraction slash, big solidus, etc.
const FAKE_SEPARATORS = /[\u{ff0f}\u{ff3c}\u{2215}\u{2044}\u{29f8}\u{29f9}\u{2216}\u{fe68}\u{2571}\u{2572}\u{3033}\u{3035}]/u
// characters Windows cannot store (':' also covers NTFS alternate data streams)
const WINDOWS_ILLEGAL = /[<>:"|?*\\/]/
// CON, PRN, AUX, NUL, COM1-9, LPT1-9 (+ superscript digits) with or without extension
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i
// 8.3 short names (PROGRA~1, REPORT~2.DOC) alias a different long name on Windows
const SHORT_83 = /~\d+(\.[^.]{0,3})?$/
// fullwidth ASCII (！ … ～)
const FULLWIDTH = /[！-～]/
const ALL_FULLWIDTH = /^[！-～]+$/

export const MAX_SEGMENT_BYTES = 255

/** The server's temp-file prefix (shared/src/product.ts PRODUCT.tmpPrefix; a test keeps the two equal). */
export const TMP_PREFIX = '.mycel-tmp-'

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length

/** A reason string if `name` is not allowed as a new path segment, else null. The reasons are the server's words
 * (server/src/team-files/errors.ts badNameKey picks the person's sentence by them). */
export function badSegment(name: string, tmpPrefix = TMP_PREFIX): string | null {
  if (name.length === 0) return 'empty name'
  if (name === '.' || name === '..') return `'${name}' is not allowed`
  if (utf8Bytes(name) > MAX_SEGMENT_BYTES) return 'name too long'
  if (CONTROL.test(name)) return 'control characters are not allowed in names'
  if (INVISIBLE.test(name)) return 'invisible or direction-changing characters are not allowed in names'
  if (FAKE_SEPARATORS.test(name)) return 'look-alike slash characters are not allowed in names'
  if (WINDOWS_ILLEGAL.test(name)) return 'characters < > : " | ? * \\ are not allowed in names'
  if (/[. ]$/.test(name)) return 'names cannot end with a dot or a space'
  if (/^\s/.test(name)) return 'names cannot start with a space'
  if (WINDOWS_RESERVED.test(name)) return `'${name}' is a reserved device name`
  if (SHORT_83.test(name)) return 'names like ABCDEF~1 (Windows short names) are not allowed'
  if (name.startsWith(tmpPrefix)) return 'reserved name'
  // fully fullwidth ASCII names (ｆｉｎａｎｃｅ) are look-alikes of real folders
  if (name.normalize('NFKC') !== name.normalize('NFC') && FULLWIDTH.test(name) && ALL_FULLWIDTH.test(name)) return 'fullwidth look-alike names are not allowed'
  return null
}

/** The first segment of a '/' path that is not allowed as a new name, with its reason, or null. */
export function newNameProblem(rel: string, tmpPrefix = TMP_PREFIX): { segment: string; reason: string } | null {
  for (const seg of rel.split('/')) {
    const reason = badSegment(seg, tmpPrefix)
    if (reason) return { segment: seg, reason }
  }
  return null
}
