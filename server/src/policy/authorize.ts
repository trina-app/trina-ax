// THE permission function. Every tool and every human file API goes through authorize().
import type { Quarantine } from '../safe-ops/quarantine'
import fs from 'node:fs'
import path from 'node:path'
import { atLeast, hiddenNow, holdsHiddenNow, inProjectZone, type Principal, type RuleSet } from './access'
import { Denied, ToolError } from './errors'
import { badSegment, foldKey, hiddenEntry } from './names'
import { parseInput, realpathCheck, walk } from './resolve'
import { lstatPinned, readdirPinned, statsInPinned } from './pinned'

export type Op = 'read' | 'write' | 'list'

/** Team-folder paths a plugin manages (a skill pack's folder skills/<plugin id>/ and everything in it). Writes there
 * (save, edit, upload, move, rename, delete, restore, mkdir) are refused for everyone, owner and admin included: the
 * files are the verified package's copy, changed only by updating, rolling back or turning off the plugin
 * (server/src/plugins/manager.ts). Its parent skills/ is a protected folder that is never moved or deleted. */
export interface ManagedPaths {
  /** the plugin managing this path (the managed folder or anything in it), or null */
  managerOf(segs: readonly string[]): string | null
  /** a plugin whose managed folder is this path or below it: moving or deleting a folder that holds one is refused */
  heldBelow(segs: readonly string[]): string | null
}

export interface FsCtx { root: string; caseInsensitive: boolean; quarantine?: Quarantine; managed?: ManagedPaths }

export interface Authorized {
  /** actual on-disk names (existing part + new names to create) */
  segs: string[]
  rel: string
  abs: string
  exists: boolean
  /** number of leading segments that exist */
  existing: number
  st?: fs.Stats
}

const hidden = (input: unknown) => `not found or no access: '${typeof input === 'string' ? input : ''}'`

export function authorize(fx: FsCtx, rules: RuleSet, user: Principal, input: unknown, op: Op,
  opts: { mustExist?: boolean; createDirs?: boolean; download?: boolean; dirs?: Map<string, string[]>; renaming?: readonly string[] } = {}): Authorized {
  const mustExist = opts.mustExist ?? op !== 'write'
  const segs = parseInput(input)
  // `dirs`: a read-only scan's memo of folder listings (resolve.ts walk); never for a write
  const w = walk(fx.root, segs, fx.caseInsensitive, op === 'write' ? undefined : opts.dirs)
  const full = [...w.actual, ...w.missing]

  // a shared project chat's call (policy/access.ts withHiddenFolders): a new entry, or a hidden one, directly in a
  // folder that holds a hidden folder is refused with one text whatever the name, so a write cannot tell a hidden name
  // from a free one (it would otherwise be "no access" against a new file made). The folder is one everyone in the chat
  // may open; commands cannot add there either (srt/mounts.ts)
  if (op === 'write') {
    const hid = full.findIndex((_, i) => hiddenNow(user, full.slice(0, i + 1)))
    const first = hid < 0 ? w.actual.length : Math.min(hid, w.actual.length)
    if (first < full.length && holdsHiddenNow(user, full.slice(0, first))) throw new Denied(lockedTop(full.slice(0, first)))
  }
  // permission is decided on the actual names (plus not-yet-existing names as typed)
  const acc = rules.access(user, full)
  if (op === 'list') { if (!rules.canList(user, full)) throw new Denied(hidden(input)) }
  else if (op === 'read' && !atLeast(acc, 'read')) throw new Denied(hidden(input))
  else if (op === 'write' && !atLeast(acc, 'write')) {
    if (atLeast(acc, 'read') && w.missing.length === 0) throw new Denied(`read-only: you cannot change '${full.join('/')}'`)
    if (atLeast(acc, 'read')) throw new Denied(`read-only folder: you cannot create files in '${full.slice(0, -1).join('/')}'`)
    // a folder or file directly in projects/: only a new project makes one there (the members-only zone has no rule for
    // a new name; docs/DECISIONS.md "Project contents only for members"). Said after the usual refusal, which is the same
    // whether the name is there or not (it stays a 404 or a 403), so it tells nothing about project folders not seen
    const why = hiddenWrite(rules, user, full, segs, input)
    if (full.length === 2 && inProjectZone(full)) throw new Denied(`${why}. Only a new project makes a folder directly in 'projects/': make a project instead, or put the item inside one`)
    throw new Denied(why)
  }
  if (w.problem) throw new Denied(w.problem)
  // after the access check: only someone who may write here learns that a plugin manages it
  if (op === 'write' && fx.managed) {
    const by = fx.managed.managerOf(full)
    if (by) throw new Denied(`managed by the plugin '${by}': change it with an update in Admin > Plugins, or copy it to another folder to edit the copy`)
  }

  const exists = w.missing.length === 0
  if (!exists) {
    // A path that is not there answers a read or a listing exactly like one the caller may not see. "not found: 'x'"
    // (a ToolError) for a missing name next to "Access denied: not found or no access: 'x'" for a 'none' rule folder
    // told the AI tools (read, list, glob, grep, make_file sources, share_file) which hidden folders exist under a
    // folder the caller can read (security r3). The HTTP routes already answered both with the same 404.
    if (mustExist && op !== 'write') throw new Denied(hidden(input))
    if (mustExist) throw new ToolError(`not found: '${full.join('/')}'`, 'not_found')
    if (w.missing.length > 1 && !opts.createDirs) throw new ToolError(`folder does not exist: '${full.slice(0, -1).join('/')}'`, 'not_found')
    if (!w.st.isDirectory()) throw new Denied(`not a folder: '${w.actual.join('/')}'`)
    // refuse creating a sibling that differs from an existing entry only by case / Unicode form / width.
    // Only a sibling the caller can see is named: a hidden one (a 'none' rule folder, .system, temp files) makes the
    // create fail exactly like a path the caller may not access, so a look-alike probe ('ⓢalaries', 'SALARIES' on
    // Linux) learns neither the hidden spelling nor anything the exact name would not tell. This message also reaches
    // the AI verbatim in tool results.
    // Writes only: the guard is about creating a name, and a read creates nothing. A read of a missing path
    // (history) that scanned the siblings answered "no access" for a hidden look-alike and "nothing here" for any other
    // name, which told a reader with only READ on the parent that the hidden entry exists (security r2).
    const k = foldKey(w.missing[0])
    // `renaming`: the entry a move renames (its path); its own old spelling is not a look-alike of its new one (a
    // case-only rename on a case-sensitive disk: Readme.md -> README.md)
    const self = opts.renaming && w.missing.length === 1 && opts.renaming.length === w.actual.length + 1 && opts.renaming.slice(0, -1).join('/') === w.actual.join('/') ? opts.renaming.at(-1) : undefined
    const clashes = op !== 'write' ? [] : readdirPinned(path.join(fx.root, ...w.actual)).filter((n) => n !== w.missing[0] && n !== self && foldKey(n) === k)
    if (clashes.length) {
      const seen = clashes.find((n) => siblingVisible(fx, rules, user, w.actual, n))
      if (seen === undefined) throw new Denied(hidden(input))
      throw new Denied(`'${seen}' already exists with almost the same name; use that name or pick a clearly different one`)
    }
  }
  realpathCheck(fx.root, w.actual)
  if (exists && w.st.isFile() && !opts.download && fx.quarantine?.hasFile(path.join(fx.root, ...full)))
    throw new ToolError('Generated output is download-only; indexing, text extraction and in-app previews are disabled.', 'safe_ops_quarantined')
  return { segs: full, rel: full.join('/'), abs: path.join(fx.root, ...full), exists, existing: w.actual.length, st: exists ? w.st : undefined }
}

/** The refusal of a new entry directly in a folder that holds a folder hidden in this call (a shared project chat). */
export const lockedTop = (folder: readonly string[]) => `nothing new can be added directly in '${folder.join('/') || '/'}' in this shared chat: save it in one of its sub-folders`

/**
 * The refusal of a write to a path the caller may not see. It must be the answer the same path would get if it were
 * not there: a missing name below a folder the caller may only read is refused as "read-only folder" (403), so a
 * hidden one there is too. Answering "no access" (404) instead told a reader of skills/ that the 'none' folder
 * skills/performance-reviews exists, through mkdir, save, upload, move or the write tool (security r3). Below a
 * folder the caller may write, a missing name would be created, so no refusal can look like that and the hidden one
 * keeps the plain "no access" (docs/DECISIONS.md). The names after the nearest readable folder are the caller's own
 * input, never the hidden entry's spelling on disk.
 */
function hiddenWrite(rules: RuleSet, user: Principal, full: readonly string[], typed: readonly string[], input: unknown): string {
  for (let k = full.length - 1; k >= 0; k--) {
    const a = rules.access(user, full.slice(0, k))
    if (!atLeast(a, 'read')) continue
    // users/ itself is readable, but every name in it except the caller's own is 'none', present or not: no access
    if (atLeast(a, 'write') || (k === 1 && full[0] === 'users')) break
    return `read-only folder: you cannot create files in '${[...full.slice(0, k), ...typed.slice(k)].slice(0, -1).join('/')}'`
  }
  return hidden(input)
}

/**
 * Whether the entry `name` in the existing folder `parent` (actual names) shows up for `user` in a listing: the same
 * test as the file screen's tree and the list tool (not a server-internal name, an allowed name, not a link, a folder
 * the caller can list or a single-link file they can read). Name-collision checks and automatic free names use it so
 * that what the caller cannot see is never named or stepped around.
 */
export function siblingVisible(fx: FsCtx, rules: RuleSet, user: Principal, parent: readonly string[], name: string): boolean {
  if (hiddenEntry(name, parent.length) || badSegment(name) !== null) return false
  let st: fs.Stats
  try { st = lstatPinned(path.join(fx.root, ...parent, name)) } catch { return false }
  const segs = [...parent, name]
  if (st.isDirectory()) return rules.canList(user, segs)
  return st.isFile() && st.nlink === 1 && atLeast(rules.access(user, segs), 'read')
}

/** visiblePath for many paths at once: each folder opened once and its names stat'ed in it (policy/pinned.ts
 * statsInPinned). Only the visible ones are in the answer. */
export function visiblePaths(fx: FsCtx, rules: RuleSet, user: Principal, rels: readonly string[]): Map<string, fs.Stats> {
  const out = new Map<string, fs.Stats>()
  const byDir = new Map<string, { segs: string[]; names: string[] }>()
  for (const rel of rels) {
    const segs = rel.split('/')
    if (segs.some((s, i) => badSegment(s) !== null || hiddenEntry(s, i))) continue
    if (!atLeast(rules.access(user, segs), 'read')) continue
    const dir = segs.slice(0, -1)
    const k = dir.join('/')
    const g = byDir.get(k) ?? { segs: dir, names: [] }
    g.names.push(segs[segs.length - 1]!)
    byDir.set(k, g)
  }
  for (const g of byDir.values()) {
    let got: { name: string; st: fs.Stats | null }[]
    try { got = statsInPinned(path.join(fx.root, ...g.segs), g.names) } catch { continue }
    for (const { name, st } of got) {
      const abs = path.join(fx.root, ...g.segs, name)
      if (!st || !st.isFile() || st.nlink > 1 || fx.quarantine?.hasFile(abs)) continue
      out.set([...g.segs, name].join('/'), st)
    }
  }
  return out
}

/** Check a path produced by the server itself (e.g. a ripgrep result, already actual names) without the walk. */
export function visiblePath(fx: FsCtx, rules: RuleSet, user: Principal, rel: string): fs.Stats | null {
  return visiblePaths(fx, rules, user, [rel]).get(rel) ?? null
}
