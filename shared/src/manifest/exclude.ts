// The one exclusion table of the folder sync (plan docs/AGENTS/plan/20261202-0756-terminal-project-git.md, "What can
// be linked, and what is never synced"). The same rules apply in the two directions: what a computer sends and what it
// receives. Not used by the server's dev environment: that walk keeps its own skip list (walk.ts SKIP_NAMES).
//
// Each path segment gets a key: default-ignorable code points (zero-width marks, variation selectors, ...) removed,
// foldKey (NFKC, lower case), then trailing dots and spaces removed. Windows and macOS open ".GIT. " or ".g​it"
// as the same folder as ".git", so the table compares keys, not raw names.
//
// Two results: 'exclude' (the path is left out with no message) and 'refuse' (a name some computer cannot use: the
// desktop leaves it out and lists it, the server refuses a send that holds it). Every rule applies on every OS: a name
// that one OS refuses (Windows: < > : " | ? *, a trailing dot or space, CON, NUL ...) is refused everywhere. The table
// is checked first, so a name that is in the table (GIT~1, a ".env" with a zero-width mark) is left out, not refused.
//
// This file must load in Bun and in Node or Electron: no imports but ./*.ts, no Bun globals, no enums or namespaces.
import { foldKey } from './fold.ts'

const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu

/** The key a segment is compared by (see the header). */
export function segmentKey(name: string): string {
  return foldKey(name.replace(IGNORABLE, '')).replace(IGNORABLE, '').replace(/[. ]+$/, '')
}

export interface ExcludeRule {
  /** short id, for tests and messages */
  id: string
  /** 'any': at any depth; 'top': only as the first segment of the path (the synced folder's own top) */
  where: 'any' | 'top'
  /** true when the segment's key matches */
  match: (key: string) => boolean
}

const among = (...names: string[]) => { const set = new Set(names); return (k: string) => set.has(k) }
const toolSettings = among('mise.toml', '.mise.toml', '.vscode', '.idea', '.npmrc', 'bunfig.toml', '.netrc')

/** The table. One row per rule of the plan; a name that matches any row is left out at that depth. */
export const EXCLUDE_RULES: readonly ExcludeRule[] = [
  // git's own data and its settings files (.gitattributes, .gitmodules, .gitignore ...); GIT~1 is the 8.3 name of .git
  { id: 'git', where: 'any', match: (k) => k.startsWith('.git') || k === 'git~1' },
  // folders that tools make again (the dev environment's SKIP_NAMES); dist and build too: each computer builds them
  { id: 'generated', where: 'any', match: among('node_modules', '.next', '.venv', '__pycache__', '.cache', '.turbo', '.svelte-kit', '.parcel-cache', 'dist', 'build') },
  // secrets
  { id: 'env', where: 'any', match: (k) => k === '.env' || k === '.envrc' || k.startsWith('.env.') || k.startsWith('.env-') },
  // tool settings that run programs or hold tokens
  { id: 'tool-settings', where: 'any', match: (k) => toolSettings(k) || k.startsWith('.yarnrc') },
  // keys (not *.key: that is also a Keynote file)
  { id: 'keys', where: 'any', match: (k) => k.endsWith('.pem') || k.endsWith('.p12') || k.startsWith('id_rsa') || k.startsWith('id_ed25519') },
  // files that the operating system makes
  { id: 'os-files', where: 'any', match: among('.ds_store', 'thumbs.db') },
  // the server's own folder at the top of a team folder
  { id: 'system', where: 'top', match: (k) => k === '.system' },
]

// Refusals, checked on the raw name (before the key removes anything) unless the comment says otherwise.
// control characters (C0, DEL, C1)
const CONTROL = /\p{Cc}/u
// format characters: bidi marks, overrides and isolates, zero-width spaces and joiners, the byte order mark, ...
const FORMAT = /\p{Cf}/u
// Windows device names, with or without a type (NUL.txt); checked on the key, so COM¹ (NFKC: COM1) and "CON." match
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)( *\..*)?$/
// 8.3 short names (PROGRA~1, REPORT~2.DOC): Windows opens them as a different long name; checked on the key
const SHORT_83 = /~\d+(\.[^.]{0,3})?$/
// characters Windows cannot store in a name (':' has its own reason above). Refused on every computer, as the team files
// refuse them (server/src/policy/names.ts): a Mac user's `q?.txt` would otherwise stop the send (Windows QA W4)
const WINDOWS_CHARS = /[<>"|?*]/
// a name that ends with a dot or a space: Windows drops them, so `notes.` and `notes` are one file there
const TRAILING_DOT_SPACE = /[. ]$/

export type NameVerdict = { kind: 'ok' } | { kind: 'exclude'; rule: string } | { kind: 'refuse'; reason: string }

/** The verdict for one path segment. `top`: the segment is the first one of the path (the synced folder's top). */
export function judgeName(name: string, top: boolean): NameVerdict {
  const key = segmentKey(name)
  for (const r of EXCLUDE_RULES) if ((r.where === 'any' || top) && r.match(key)) return { kind: 'exclude', rule: r.id }
  if (name.includes(':') || key.includes(':')) return { kind: 'refuse', reason: 'colon' }
  if (CONTROL.test(name)) return { kind: 'refuse', reason: 'control character' }
  if (FORMAT.test(name)) return { kind: 'refuse', reason: 'format character' }
  if (DEVICE.test(key)) return { kind: 'refuse', reason: 'device name' }
  if (SHORT_83.test(key)) return { kind: 'refuse', reason: 'short name' }
  if (WINDOWS_CHARS.test(name)) return { kind: 'refuse', reason: 'windows character' }
  if (TRAILING_DOT_SPACE.test(name)) return { kind: 'refuse', reason: 'trailing dot or space' }
  return { kind: 'ok' }
}

export type PathVerdict = { kind: 'ok' } | { kind: 'exclude'; rule: string; segment: string } | { kind: 'refuse'; reason: string; segment?: string }

/**
 * The verdict for a path relative to the synced folder ('/' between segments). Refused as a whole: empty, absolute,
 * a drive letter, a backslash, NUL, an empty segment, '.', '..' or a segment of only dots, spaces or
 * ignorable marks. Else the first segment that is excluded or refused
 * decides, from the top down (a file in an excluded folder is excluded).
 */
export function judgePath(rel: string): PathVerdict {
  if (rel === '') return { kind: 'refuse', reason: 'empty path' }
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return { kind: 'refuse', reason: 'absolute path' }
  if (rel.includes('\\')) return { kind: 'refuse', reason: 'backslash' }
  if (rel.includes('\0')) return { kind: 'refuse', reason: 'NUL' }
  const parts = rel.split('/')
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i]!
    // a name of only dots, spaces or ignorable marks is empty on Windows ('...' is '..' or nothing there)
    if (seg === '' || seg === '.' || seg === '..' || segmentKey(seg) === '') return { kind: 'refuse', reason: 'bad segment', segment: seg }
    const v = judgeName(seg, i === 0)
    if (v.kind !== 'ok') return { ...v, segment: seg }
  }
  return { kind: 'ok' }
}

/** True when the path is left out by the table (a refused path is not "excluded": the caller must stop on it). */
export const excludedPath = (rel: string) => judgePath(rel).kind === 'exclude'

/** The key of a whole path: segmentKey of each segment. Two paths with one key are one file on some computer. */
export const pathKey = (rel: string) => rel.split('/').map(segmentKey).join('/')

/**
 * Paths that a computer which folds case or Unicode (macOS, Windows) takes as one file or one folder: groups of path
 * prefixes with one key (pathKey) but different names ("Logo.png" and "logo.png"; "Src/a.js" and "src/b.js" give
 * "Src" and "src"). A send or a receive that holds any group is refused. Each group lists its names in input order;
 * an empty list means no collision.
 */
export function foldCollisions(paths: Iterable<string>): string[][] {
  const by = new Map<string, string[]>()
  for (const p of paths) {
    const parts = p.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const raw = parts.slice(0, i).join('/')
      const k = pathKey(raw)
      const g = by.get(k)
      if (!g) by.set(k, [raw])
      else if (!g.includes(raw)) g.push(raw)
    }
  }
  return [...by.values()].filter((g) => g.length > 1)
}
