// The walk of a folder for a hash manifest (path -> size, times, sha256), and the rules it uses: the names it skips,
// the file cap, and when a file must be hashed again. Moved from the server's dev environment
// (server/src/devenv/snapshot.ts), which keeps the parts that only the server can do: the safe read (readInside, with
// a Bun-only open-file path), the content store and the run's placeholder names.
//
// This file must load in Bun (server) and in Node or Electron (desktop app): node: built-ins only, relative imports
// with their .ts extension, no Bun globals, and no syntax that Node's type stripping refuses (enums, namespaces,
// parameter properties). tests/unit/shared-manifest.test.ts loads it in Node.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** Folders skipped by name at any depth by the server's dev environment. A different list from the sync's exclusion
 * table (exclude.ts): this one compares the exact name, with no case or Unicode fold. */
export const SKIP_NAMES: ReadonlySet<string> = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.venv', '__pycache__', '.cache', '.turbo', '.svelte-kit', '.parcel-cache'])
/** SKIP_NAMES, and .env files and folders (secrets) */
export const skipName = (n: string) => SKIP_NAMES.has(n) || n === '.env' || n.startsWith('.env.') || n.startsWith('.env-')

/** A walk lists at most this many files; past it the manifest is truncated. */
export const SNAPSHOT_MAX_FILES = 20_000
/** larger files are not hashed (size and times only) */
export const HASH_MAX_BYTES = 32 << 20

export interface Entry { size: number; mtimeMs: number; ctimeMs: number; ino: number; sha256: string | null }
/** `unkept`: files whose content is not in the store (too large for it, over its total, or unreadable now);
 * `skipped`: folders skipped by name that hold something (node_modules, .git, .env*: no content of theirs is tracked).
 * Both only when the snapshot was taken with `report` (the own-folder window, server/src/devenv/track.ts). */
export interface Manifest { at: string; files: Record<string, Entry>; truncated: boolean; unkept?: string[]; skipped?: string[] }
export interface Change { path: string; action: 'create' | 'update' | 'delete'; before: string | null; after: string | null; size: number | null }

export const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')

/**
 * True when a file is the same as its last entry, so its hash can be used again with no read: size, mtime, ctime and
 * inode are all equal. A process can set mtime back (touch -d) but not ctime, and a file put in place by a rename has
 * a new inode.
 */
export function sameStat(old: Entry | undefined, st: { size: number; mtimeMs: number; ctimeMs: number; ino: number }): old is Entry {
  return !!old && old.size === st.size && old.mtimeMs === st.mtimeMs && old.ctimeMs === st.ctimeMs && old.ino === st.ino
}

/** The entries of a folder; an empty list when it cannot be read. */
export function safeList(d: string): fs.Dirent[] {
  try { return fs.readdirSync(d, { withFileTypes: true }) } catch { return [] }
}

export interface WalkHooks {
  /**
   * Called for each name in a folder before anything else. 'skip': the name is not walked or listed (the caller can
   * note it); 'go': walk it (a folder) or list it (a file).
   */
  enter: (rel: string, e: fs.Dirent) => 'skip' | 'go'
  /** Called for each regular file (lstat, so a link is never a file here), in list order. */
  file: (rel: string, abs: string, st: fs.Stats) => void
  /** default SNAPSHOT_MAX_FILES */
  maxFiles?: number
}

/**
 * Walk `root/folder` (folder relative to root, '' for root itself; `rel` paths are relative to root and use '/').
 * Links are not followed and not listed; other entries that are not folders or regular files are not listed. Stops
 * at `maxFiles` files: `truncated` is then true and the files past it were not seen.
 */
export function walkFolder(root: string, folder: string, hooks: WalkHooks): { truncated: boolean } {
  const max = hooks.maxFiles ?? SNAPSHOT_MAX_FILES
  let count = 0, truncated = false
  const walk = (rel: string) => {
    for (const e of safeList(path.join(root, rel))) {
      if (truncated) return
      const r = rel ? `${rel}/${e.name}` : e.name
      if (hooks.enter(r, e) === 'skip') continue
      if (e.isDirectory()) { walk(r); continue }
      if (!e.isFile()) continue
      if (++count > max) { truncated = true; return }
      const abs = path.join(root, r)
      let st: fs.Stats
      try { st = fs.lstatSync(abs) } catch { continue }
      if (!st.isFile()) continue
      hooks.file(r, abs, st)
    }
  }
  walk(folder)
  return { truncated }
}

/** True when a name skipped by the walk holds something: a file, or a folder that is not empty. */
export function holdsSomething(abs: string, e: fs.Dirent): boolean {
  return e.isFile() || (e.isDirectory() && safeList(abs).length > 0)
}

/** What changed from `a` to `b` (content: by hash; a file too large to hash: by size and mtime). */
export function diffSnapshots(a: Manifest | null, b: Manifest): Change[] {
  const out: Change[] = []
  const before = a?.files ?? {}
  for (const [p, e] of Object.entries(b.files)) {
    const o = before[p]
    if (!o) out.push({ path: p, action: 'create', before: null, after: e.sha256, size: e.size })
    else if (e.sha256 !== null && o.sha256 !== null ? e.sha256 !== o.sha256 : (e.size !== o.size || e.mtimeMs !== o.mtimeMs)) out.push({ path: p, action: 'update', before: o.sha256, after: e.sha256, size: e.size })
  }
  // a truncated snapshot does not know about the files it did not reach: no deletes from it
  if (!b.truncated) for (const p of Object.keys(before)) if (!(p in b.files)) out.push({ path: p, action: 'delete', before: before[p]!.sha256, after: null, size: null })
  return out.sort((x, y) => x.path.localeCompare(y.path))
}
