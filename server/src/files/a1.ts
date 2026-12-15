// A1 notation and defined names of a spreadsheet range, without a parser library: shared by the office worker's
// `sheet-range` mode (files/sheet-range.ts) and the artifacts content check (artifacts/model.ts), which runs in the
// server process.
const COLS_MAX = 16_384
const ROWS_MAX = 1_048_576
export const colIndex = (s: string) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
/** A1 notation: "B2:D14", "C5", "A:C" (whole columns), "3:10" (whole rows); 0-based, end inclusive, Infinity when
 * the range runs to the sheet's end. null: not A1 notation (maybe a defined name). */
export function parseA1(s: string): { c0: number; r0: number; c1: number; r1: number } | null {
  const m = /^\s*\$?([A-Za-z]{1,3})?\$?(\d{1,7})?\s*(?::\s*\$?([A-Za-z]{1,3})?\$?(\d{1,7})?)?\s*$/.exec(s)
  if (!m || (!m[1] && !m[2])) return null
  const colon = s.includes(':')
  if (colon && !m[3] && !m[4]) return null
  // one cell needs both its column and its row ("C5"; "ABC" may be a defined name)
  if (!colon && (!m[1] || !m[2])) return null
  // a whole column ("A:C") has letters only on both sides, a whole row ("3:10") digits only
  if (colon && (!!m[1] !== !!m[3] || !!m[2] !== !!m[4])) return null
  const c0 = m[1] ? colIndex(m[1]) : 0
  const r0 = m[2] ? Number(m[2]) - 1 : 0
  const c1 = colon ? (m[3] ? colIndex(m[3]) : COLS_MAX - 1) : c0
  const r1 = colon ? (m[4] ? Number(m[4]) - 1 : Infinity) : r0
  if (r0 < 0 || c0 >= COLS_MAX || c1 >= COLS_MAX || r0 >= ROWS_MAX || (Number.isFinite(r1) && r1 >= ROWS_MAX)) return null
  return { c0: Math.min(c0, c1), r0: Math.min(r0, r1), c1: Math.max(c0, c1), r1: Math.max(r0, r1) }
}
/** a defined name: letters, digits, "_" and "."; never something A1 notation takes */
export const DEFINED_NAME = /^[\p{L}_][\p{L}\p{N}_.]{0,254}$/u

