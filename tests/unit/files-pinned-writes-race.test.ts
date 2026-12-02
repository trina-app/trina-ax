// The race of plan item 2 (docs/AGENTS/plan/20261202-0430-store-race-free-writes.md): a person's own dev environment
// run swaps a folder in their personal folder for a link to a place outside the team folder between the server's check
// and its write. Every write path of the Files screen and the AI (save, replace, new folder, move, copy, folder copy,
// delete to the trash, recursive delete, upload) must then leave the outside untouched.
//
// 1. Forced: the swap happens right before the server's change. With the held-folder writes (policy/pinned.ts) the swap
//    is made from its test hook; on a build without them (dev before this change) from a spy on the fs call that makes
//    the change, so the same test shows the hole there.
// 2. Stress: a child process swaps the folder and the link in a tight loop while the server writes there.
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { componentC } from '../../server/src/team-files/component'
import { writeTemp } from '../../server/src/team-files/place'
import { makeCApp, sha256hex, type CApp } from '../lib/c-app'

setDefaultTimeout(120_000)

type Dirfd = typeof import('../../server/src/policy/pinned')
let dirfd: Dirfd | null = null
let A: CApp
let team: string, outside: string, a: string
const files = () => componentC(A.ctx).files

beforeAll(async () => {
  dirfd = await import('../../server/src/policy/pinned').catch(() => null)
  A = await makeCApp('files-dirfd-race')
  team = fs.realpathSync(A.team)
  outside = path.join(path.dirname(team), 'outside')
  a = path.join(team, 'users', 'alice', 'a')
})
afterAll(async () => { dirfd?.__setRaceHook(null); await A.close() })

/** What is outside now: every path below it with its bytes (a folder as '/'). */
function snapshot(dir = outside, rel = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name)
    if (e.isDirectory()) { out[r] = '/'; Object.assign(out, snapshot(dir, r)) } else out[r] = fs.readFileSync(path.join(dir, r), 'utf8')
  }
  return out
}

beforeEach(() => {
  // users/alice/a with a file and a folder; outside/a the same names, other bytes
  for (const p of [a, path.join(path.dirname(a), 'a-real'), outside]) fs.rmSync(p, { recursive: true, force: true })
  fs.rmSync(path.join(team, 'users/alice/b'), { recursive: true, force: true })
  for (const root of [a, path.join(outside, 'a')]) {
    const mine = root === a
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(root, 'x.md'), mine ? 'mine' : 'SECRET')
    fs.writeFileSync(path.join(root, 'sub', 'y.md'), mine ? 'mine too' : 'SECRET TOO')
  }
  fs.mkdirSync(path.join(team, 'users/alice/b'))
})

/** Swap users/alice/a for a link to outside/a the first time the server is about to change something there. */
function armSwap(o: { to?: 'outside' | 'inside'; at?: 'walk' | 'change' } = {}): { restore: () => void; swapped: () => boolean } {
  let done = false
  const real = path.join(path.dirname(a), 'a-real')
  const swap = () => {
    if (done) return
    done = true
    fs.renameSync(a, o.to === 'inside' ? path.join(team, 'users/alice/b/a-moved') : real)
    if (o.to !== 'inside') fs.symlinkSync(path.join(outside, 'a'), a)
  }
  const near = (p: unknown) => typeof p === 'string' && (p === a || p.startsWith(a + path.sep))
  // a build with the held-folder writes: its hook, right before each change
  // ('walk': while the folders are opened one by one; 'change': right before the change, after the walk)
  dirfd?.__setRaceHook((op, dir, name) => { if (((op === 'walk') === (o.at === 'walk')) && (near(path.join(dir, name)) || near(dir))) swap() })
  // a build without them: the fs calls that make the change
  const spies = (['renameSync', 'mkdirSync', 'rmSync', 'unlinkSync', 'rmdirSync', 'openSync', 'writeFileSync'] as const).map((m) => {
    const orig = (fs as any)[m].bind(fs)
    return spyOn(fs as any, m).mockImplementation((...args: unknown[]) => {
      if (!dirfd && (near(args[0]) || near(args[1])) && !(m === 'openSync' && !String(args[0]).includes('.mycel-tmp-'))) swap()
      return orig(...args)
    })
  })
  const copy = fs.promises.copyFile.bind(fs.promises)
  const cspy = spyOn(fs.promises, 'copyFile').mockImplementation(async (src: any, dst: any, mode?: number) => { if (!dirfd && (near(src) || near(dst))) swap(); return copy(src, dst, mode) })
  return {
    swapped: () => done,
    restore: () => {
      dirfd?.__setRaceHook(null)
      for (const s of spies) s.mockRestore()
      cspy.mockRestore()
      try { if (fs.lstatSync(a).isSymbolicLink()) { fs.unlinkSync(a); fs.renameSync(real, a) } } catch { /* as it is */ }
    },
  }
}

const ME = 'alice'
const rel = (p: string) => `users/alice/${p}`
const cases: [string, () => Promise<unknown> | unknown][] = [
  ['save a new file', () => files().save(ME, rel('a/new.md'), 'hello', null)],
  ['save over a file', async () => files().save(ME, rel('a/x.md'), 'changed', sha256hex(new TextEncoder().encode('mine')))],
  ['make a folder', () => files().mkdir(ME, rel('a/newdir'))],
  ['move a file out', () => files().move(ME, rel('a/x.md'), rel('b/x.md'), 'fail')],
  ['move a file in', () => { fs.writeFileSync(path.join(team, 'users/alice/b/z.md'), 'mine'); return files().move(ME, rel('b/z.md'), rel('a/z.md'), 'fail') }],
  ['copy a file out', () => files().copy(ME, rel('a/x.md'), rel('b/x-copy.md'))],
  ['copy a file in', () => { fs.writeFileSync(path.join(team, 'users/alice/b/z.md'), 'mine'); return files().copy(ME, rel('b/z.md'), rel('a/z.md')) }],
  ['copy a folder out', () => files().copyFolderTree(ME, rel('a/sub'), rel('b'))],
  ['delete a file (trash)', () => files().remove(ME, rel('a/x.md'))],
  ['delete a folder (trash)', () => files().remove(ME, rel('a/sub'))],
  ['remove a folder for good', () => files().discardCopy(ME, rel('a/sub'))],
  ['upload into it', async () => {
    const src = await writeTemp(path.join(A.data, 'up'), new TextEncoder().encode('uploaded'))
    return files().placeUpload(ME, rel('a'), 'up.md', src, 'fail', sha256hex(new TextEncoder().encode('uploaded')))
  }],
]

for (const at of ['change', 'walk'] as const) for (const [name, run] of cases) test(`forced swap to a link (${at === 'walk' ? 'during the walk' : 'right before the change'}): ${name} leaves the outside untouched`, async () => {
  const before = snapshot()
  const s = armSwap({ at })
  try { await run() } catch { /* refused: fine */ } finally { s.restore() }
  expect(s.swapped()).toBe(true)
  expect(snapshot()).toEqual(before)
})

test('forced move of the folder inside the team: the write is refused with the usual words, no temp file left', async () => {
  if (!dirfd) throw new Error('needs the held-folder writes (policy/pinned.ts)')
  const s = armSwap({ to: 'inside' })
  let err: unknown = null
  try { files().save(ME, rel('a/new.md'), 'hello', null) } catch (e) { err = e } finally { s.restore() }
  expect(s.swapped()).toBe(true)
  expect(String((err as Error)?.message)).toContain('path changed while writing')
  const moved = path.join(team, 'users/alice/b/a-moved')
  expect(fs.readdirSync(moved).sort()).toEqual(['sub', 'x.md'])
})

test('stress: a loop that swaps the folder and a link for 3 s never gets a write outside', async () => {
  const before = snapshot()
  const real = path.join(path.dirname(a), 'a-real')
  // the child swaps a <-> link with renames (each step atomic), as a box_shell loop would
  const script = `
    const fs = require('node:fs'); const [a, real, target, ms] = process.argv.slice(2)
    const tmpLink = a + '-l'
    try { fs.symlinkSync(target, tmpLink) } catch {}
    const end = Date.now() + Number(ms)
    while (Date.now() < end) {
      try { fs.renameSync(a, real); fs.renameSync(tmpLink, a) } catch {}
      try { fs.renameSync(a, tmpLink); fs.renameSync(real, a) } catch {}
    }
    try { if (fs.lstatSync(a).isSymbolicLink()) { fs.unlinkSync(a); fs.renameSync(real, a) } } catch {}
    try { fs.unlinkSync(tmpLink) } catch {}
  `
  const child = Bun.spawn([process.execPath, '-e', script, a, real, path.join(outside, 'a'), '3000'], { stdout: 'ignore', stderr: 'ignore' })
  let n = 0, ok = 0
  const end = Date.now() + 3000
  while (Date.now() < end && n < 2000) {
    const i = n++
    try {
      switch (i % 6) {
        case 0: files().save(ME, rel(`a/s${i}.md`), 'x', null); break
        case 1: files().mkdir(ME, rel(`a/d${i}`)); break
        case 2: files().save(ME, rel(`b/m${i}.md`), 'x', null); files().move(ME, rel(`b/m${i}.md`), rel(`a/m${i}.md`), 'fail'); break
        case 3: files().remove(ME, rel(`a/s${i - 3}.md`)); break
        case 4: files().move(ME, rel(`a/m${i - 2}.md`), rel(`b/back${i}.md`), 'fail'); break
        case 5: await files().copy(ME, rel(`b/back${i - 1}.md`), rel(`a/c${i}.md`)); break
      }
      ok++
    } catch { /* refused or not there: fine */ }
  }
  await child.exited
  expect(n).toBeGreaterThan(20)
  expect(ok).toBeGreaterThan(0)
  expect(snapshot()).toEqual(before)
})
