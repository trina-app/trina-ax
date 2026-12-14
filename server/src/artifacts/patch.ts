// The `edit` action's patch (docs/design/artifacts.md §4.1, §4.3): operations on the content JSON by JSON Pointer
// (RFC 6901: "/slides/3/slots/title", "~1" for "/", "~0" for "~"). A patch changes slot values and adds, removes or
// moves whole slides, blocks and tiles; it never reaches the template, the brand or anything outside `content`, and the
// result is checked whole again (validate.ts), so a patch cannot write a coordinate, a colour or markup either.
//   { op: "set",    path, value }   replace a value, or add a slot to a slide
//   { op: "insert", path, value }   into an array before the index ("-" or the length: at the end)
//   { op: "remove", path }          an array item or an optional slot
//   { op: "move",   from, path }    an array item to another index (path as after the removal)
// Applied to a copy; the first failing operation stops it with its index and reason.
import { z } from 'zod'

export const PatchOp = z.object({
  op: z.enum(['set', 'insert', 'remove', 'move']),
  path: z.string().max(300),
  from: z.string().max(300).optional(),
  value: z.unknown().optional(),
}).strict()
export type PatchOp = z.infer<typeof PatchOp>
export const PATCH_MAX_OPS = 200

export class PatchError extends Error {}
/** names that would reach an object's prototype: never a key */
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor'])

function pointer(p: string): string[] {
  if (p === '') throw new PatchError('the whole content cannot be replaced: name a part of it ("/slides/2/slots/title")')
  if (!p.startsWith('/')) throw new PatchError(`"${p}" is not a path: it starts with "/"`)
  return p.slice(1).split('/').map((s) => {
    const k = s.replace(/~1/g, '/').replace(/~0/g, '~')
    if (FORBIDDEN.has(k)) throw new PatchError(`"${k}" is not allowed in a path`)
    return k
  })
}
type Box = Record<string, unknown> | unknown[]
const isBox = (v: unknown): v is Box => typeof v === 'object' && v !== null
function parentOf(root: Box, segs: string[], p: string): { parent: Box; key: string } {
  let cur: unknown = root
  for (const s of segs.slice(0, -1)) {
    if (!isBox(cur)) throw new PatchError(`nothing at ${p}`)
    if (Array.isArray(cur)) { const i = index(s, cur.length - 1, p); cur = cur[i] } else { if (!Object.hasOwn(cur, s)) throw new PatchError(`nothing at ${p}`); cur = cur[s] }
  }
  if (!isBox(cur)) throw new PatchError(`nothing at ${p}`)
  return { parent: cur, key: segs.at(-1)! }
}
function index(s: string, max: number, p: string): number {
  if (!/^(0|[1-9]\d*)$/.test(s)) throw new PatchError(`"${s}" in ${p} is not an index`)
  const i = Number(s)
  if (i > max) throw new PatchError(`index ${i} in ${p} is past the end (${max < 0 ? 'the list is empty' : `last index ${max}`})`)
  return i
}
const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))

function take(root: Box, p: string): unknown {
  const { parent, key } = parentOf(root, pointer(p), p)
  if (Array.isArray(parent)) return parent.splice(index(key, parent.length - 1, p), 1)[0]
  if (!Object.hasOwn(parent, key)) throw new PatchError(`nothing at ${p}`)
  const v = parent[key]
  delete parent[key]
  return v
}
function put(root: Box, p: string, value: unknown, insert: boolean) {
  const { parent, key } = parentOf(root, pointer(p), p)
  if (Array.isArray(parent)) {
    if (insert) parent.splice(key === '-' ? parent.length : index(key, parent.length, p), 0, value)
    else parent[index(key, parent.length - 1, p)] = value
    return
  }
  if (insert) throw new PatchError(`insert goes into a list; ${p} is not in one (use set)`)
  parent[key] = value
}

/** The content after the patch (a new object; `content` is left as it was). */
export function applyPatch<T>(content: T, ops: readonly PatchOp[]): T {
  const root = copy(content) as Box
  ops.forEach((o, i) => {
    try {
      if (o.op === 'set' || o.op === 'insert') {
        if (o.value === undefined) throw new PatchError(`${o.op} needs a value`)
        put(root, o.path, copy(o.value), o.op === 'insert')
      } else if (o.op === 'remove') take(root, o.path)
      else {
        if (!o.from) throw new PatchError('move needs from')
        put(root, o.path, take(root, o.from), true)
      }
    } catch (e) {
      if (e instanceof PatchError) throw new PatchError(`patch[${i}] (${o.op} ${o.path}): ${e.message}`)
      throw e
    }
  })
  return root as T
}
