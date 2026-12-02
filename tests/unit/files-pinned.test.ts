// policy/pinned.ts: every use of a path below the team root starts from the root and never follows a link at any step,
// so what authorize() checked is what is opened, listed, written, renamed or removed (docs/AGENTS/plan/20261202-0353-
// files-toctou-open-checked.md). Without a link the operations answer exactly like node:fs (same results, same error
// codes); a path outside every team root is node:fs itself. The race itself: tests/security/files-toctou-race.test.ts.
// Fixture: alice = marketing, writes users/alice; groups/finance is finance's only (CANARY-FIN-7731).
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { makeEnv } from '../lib/env'
import { RuleSet } from '../../server/src/policy/access'
import { authorize } from '../../server/src/policy/authorize'
import { Denied } from '../../server/src/policy/errors'
import { copyPinned, LINKED, lstatPinned, mkdirPinned, mkdirsPinned, openPinned, pinnedMode, readdirPinned, readdirTypesPinned, readFilePinned, renamePinned, rmdirPinned, rmTreePinned, statsInPinned, teamPathOf, unlinkIfTherePinned, unlinkPinned, writeNewPinned } from '../../server/src/policy/pinned'
import { atomicWrite, readRegular } from '../../server/src/files/store'

const env = makeEnv('unit-files-pinned')
const team = env.files.fx.root
const fin = path.join(team, 'groups/finance')
const finNames = () => fs.readdirSync(fin).sort()
const FIN = finNames()
const at = (...p: string[]) => path.join(team, 'users/alice', ...p)
const code = (fn: () => unknown): string => { try { fn(); return 'ok' } catch (e: any) { return e instanceof Denied ? `denied:${e.message}` : e.code } }
const C = fs.constants

// users/alice/p: sub/f.txt (alice's own), lnk -> ../../../groups/finance (a link a command of hers left)
fs.mkdirSync(at('p/sub'), { recursive: true })
fs.writeFileSync(at('p/sub/f.txt'), 'alice\n')
fs.symlinkSync('../../../groups/finance', at('p/lnk'))
fs.symlinkSync('f.txt', at('p/sub/f-link'))

describe('the platform', () => {
  test('Linux and macOS use the descriptor walk (never the plain fallback)', () => {
    if (process.platform === 'linux') expect(pinnedMode()).toBe('linux')
    if (process.platform === 'darwin') expect(pinnedMode()).toBe('mac')
  })
  test('the team root is registered; a path outside it is not a team path', () => {
    expect(teamPathOf(at('p/sub/f.txt'))?.segs).toEqual(['users', 'alice', 'p', 'sub', 'f.txt'])
    expect(teamPathOf(os.tmpdir())).toBeNull()
  })
})

describe('a link on the way is refused by every operation, and nothing happens behind it', () => {
  const via = (...p: string[]) => at('p/lnk', ...p)
  const refused = `denied:${LINKED}`
  test('open, lstat, read, list', () => {
    expect(code(() => openPinned(via('budget.md'), C.O_RDONLY))).toBe(refused)
    expect(code(() => lstatPinned(via('budget.md')))).toBe(refused)
    expect(code(() => readFilePinned(via('budget.md')))).toBe(refused)
    expect(code(() => readdirPinned(via()))).toBe(refused)
    expect(code(() => readdirTypesPinned(via()))).toBe(refused)
  })
  test('create, mkdir, rename (either side), unlink, rmdir, remove a tree, copy', async () => {
    expect(code(() => writeNewPinned(via('planted.md'), Buffer.from('x')))).toBe(refused)
    expect(code(() => openPinned(via('planted2.md'), C.O_WRONLY | C.O_CREAT | C.O_EXCL, 0o600))).toBe(refused)
    expect(code(() => mkdirPinned(via('newdir')))).toBe(refused)
    expect(code(() => mkdirsPinned(via('a/b')))).toBe(refused)
    expect(code(() => renamePinned(via('budget.md'), at('p/taken.md')))).toBe(refused)
    expect(code(() => renamePinned(at('p/sub/f.txt'), via('f.txt')))).toBe(refused)
    expect(code(() => unlinkPinned(via('budget.md')))).toBe(refused)
    expect(code(() => rmdirPinned(via('nothing')))).toBe(refused)
    expect(code(() => rmTreePinned(via('budget.md')))).toBe(refused)
    expect(code(() => statsInPinned(via()))).toBe(refused)
    expect(code(() => statsInPinned(via(), ['budget.md']))).toBe(refused)
    expect(code(() => unlinkIfTherePinned(via('budget.md')))).toBe(refused)
    let copied = 'ok'
    try { await copyPinned(via('budget.md'), at('p/copy.md')) } catch (e: any) { copied = e instanceof Denied ? `denied:${e.message}` : e.code }
    expect(copied).toBe(refused)
    expect(fs.existsSync(at('p/copy.md'))).toBe(false)
    expect(fs.existsSync(at('p/taken.md'))).toBe(false)
    expect(fs.readFileSync(at('p/sub/f.txt'), 'utf8')).toBe('alice\n')
    expect(finNames()).toEqual(FIN)
  })
  test('removing a tree that holds a link removes the link itself, never what it points at', () => {
    fs.mkdirSync(at('t/in'), { recursive: true })
    fs.writeFileSync(at('t/in/x.md'), 'x')
    fs.symlinkSync('../../../../groups/finance', at('t/in/fin'))
    rmTreePinned(at('t'))
    expect(fs.existsSync(at('t'))).toBe(false)
    expect(finNames()).toEqual(FIN)
  })
})

describe('without a link: the answers of node:fs', () => {
  test('the same results', () => {
    const fd = openPinned(at('p/sub/f.txt'), C.O_RDONLY)
    try { expect(fs.fstatSync(fd).ino).toBe(fs.lstatSync(at('p/sub/f.txt')).ino) } finally { fs.closeSync(fd) }
    expect(lstatPinned(at('p/sub/f.txt')).ino).toBe(fs.lstatSync(at('p/sub/f.txt')).ino)
    expect(lstatPinned(at('p/sub/f-link')).isSymbolicLink()).toBe(true)
    expect(readdirPinned(at('p/sub')).sort()).toEqual(fs.readdirSync(at('p/sub')).sort())
    const types = (es: { name: string; isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }[]) => es.map((e) => `${e.name}:${e.isFile()}${e.isDirectory()}${e.isSymbolicLink()}`).sort()
    expect(types(readdirTypesPinned(at('p')))).toEqual(types(fs.readdirSync(at('p'), { withFileTypes: true })))
    expect(readFilePinned(at('p/sub/f.txt'), 'utf8')).toBe('alice\n')
    mkdirsPinned(at('n/a/b'))
    expect(fs.lstatSync(at('n/a/b')).isDirectory()).toBe(true)
    writeNewPinned(at('n/a/b/w.md'), Buffer.from('w'), 0o600)
    renamePinned(at('n/a/b/w.md'), at('n/w.md'))
    expect(fs.readFileSync(at('n/w.md'), 'utf8')).toBe('w')
    unlinkPinned(at('n/w.md'))
    rmdirPinned(at('n/a/b'))
    rmTreePinned(at('n'))
    expect(fs.existsSync(at('n'))).toBe(false)
  })
  test('the names of a folder with their lstat, the folder opened once', () => {
    const got = new Map(statsInPinned(at('p')).map((e) => [e.name, e.st]))
    expect([...got.keys()].sort()).toEqual(fs.readdirSync(at('p')).sort())
    for (const [n, st] of got) expect(st?.ino).toBe(fs.lstatSync(at('p', n)).ino)
    expect(got.get('lnk')?.isSymbolicLink()).toBe(true)
    const some = statsInPinned(at('p/sub'), ['f.txt', 'none.md', '../f.txt'])
    expect(some.map((e) => [e.name, e.st?.isFile() ?? null])).toEqual([['f.txt', true], ['none.md', null], ['../f.txt', null]])
  })
  test('a name with NUL is refused as node:fs refuses it (never cut short at the C call)', () => {
    fs.writeFileSync(at('p/victim'), 'keep')
    for (const fn of [() => unlinkPinned(at('p/victim\0.tmp')), () => lstatPinned(at('p/victim\0.tmp')), () => mkdirPinned(at('p/victim\0d')),
      () => renamePinned(at('p/victim\0.tmp'), at('p/other')), () => rmdirPinned(at('p/victim\0d'))]) expect(code(fn)).toBe('ERR_INVALID_ARG_VALUE')
    expect(fs.readFileSync(at('p/victim'), 'utf8')).toBe('keep')
    unlinkIfTherePinned(at('p/victim'))
    unlinkIfTherePinned(at('p/victim'))
    expect(fs.existsSync(at('p/victim'))).toBe(false)
  })
  test('the same error codes', () => {
    expect(code(() => openPinned(at('p/none.md'), C.O_RDONLY))).toBe('ENOENT')
    expect(code(() => openPinned(at('nofolder/x.md'), C.O_RDONLY))).toBe('ENOENT')
    expect(code(() => lstatPinned(at('p/none.md')))).toBe('ENOENT')
    expect(code(() => readdirPinned(at('p/none')))).toBe('ENOENT')
    expect(code(() => mkdirPinned(at('p/sub')))).toBe('EEXIST')
    expect(code(() => writeNewPinned(at('p/sub/f.txt'), Buffer.from('x')))).toBe('EEXIST')
    expect(code(() => rmdirPinned(at('p/sub')))).toBe('ENOTEMPTY')
    expect(code(() => unlinkPinned(at('p/none.md')))).toBe('ENOENT')
    expect(code(() => renamePinned(at('p/none.md'), at('p/x.md')))).toBe('ENOENT')
    // a link as the last name: refused by the open as before (O_NOFOLLOW), not as a changed path
    expect(code(() => openPinned(at('p/sub/f-link'), C.O_RDONLY))).toBe('ELOOP')
    expect(code(() => rmTreePinned(at('p/none')))).toBe('ok')
  })
  test('a path outside every team root is plain node:fs (a link there is followed as before)', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pinned-'))
    try {
      fs.mkdirSync(path.join(base, 'real'))
      fs.writeFileSync(path.join(base, 'real/x'), 'x')
      fs.symlinkSync('real', path.join(base, 'l'))
      expect(readFilePinned(path.join(base, 'l/x'), 'utf8')).toBe('x')
      expect(readdirPinned(path.join(base, 'l'))).toEqual(['x'])
      // an upload from a server folder (os.tmpdir() is below the link /var on macOS) into the team folder and back
      renamePinned(path.join(base, 'l/x'), at('p/in.md'))
      expect(fs.readFileSync(at('p/in.md'), 'utf8')).toBe('x')
      renamePinned(at('p/in.md'), path.join(base, 'l/x'))
      expect(fs.readFileSync(path.join(base, 'real/x'), 'utf8')).toBe('x')
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  })
})

// The check, then the swap, then the use: what each use does when the folder it checked is a link by then.
describe('checked, then swapped for a link, then used', () => {
  const rules = RuleSet.load(env.db)
  const alice = env.files.principal('alice')
  const swap = (dir: string) => { fs.renameSync(dir, dir + '.real'); fs.symlinkSync('../../groups/finance', dir) }
  const unswap = (dir: string) => { fs.unlinkSync(dir); fs.renameSync(dir + '.real', dir) }
  test('a write (store.ts atomicWrite) lands nowhere', () => {
    fs.mkdirSync(at('q'))
    const r = authorize(env.files.fx, rules, alice, 'users/alice/q/new.md', 'write')
    swap(at('q'))
    // refused by the held-folder walk (policy/pinned.ts openDir: "path changed while writing"), which meets the link first
    try { expect(code(() => atomicWrite(team, r.segs, Buffer.from('PLANTED')))).toMatch(/^denied:path changed (while writing|.*\(symbolic link\))$/) } finally { unswap(at('q')) }
    expect(finNames()).toEqual(FIN)
    expect(fs.readdirSync(at('q'))).toEqual([])
  })
  test('a read (store.ts readRegular with the check\'s lstat) gives nothing of the other file', () => {
    fs.mkdirSync(at('r'))
    fs.writeFileSync(at('r/budget.md'), 'alice budget\n')
    const r = authorize(env.files.fx, rules, alice, 'users/alice/r/budget.md', 'read')
    swap(at('r'))
    try { expect(() => readRegular(r.abs, undefined, r.st)).toThrow(Denied) } finally { unswap(at('r')) }
    expect(readRegular(r.abs, undefined, r.st).bytes.toString()).toBe('alice budget\n')
  })
  test('a listing names nothing of the other folder', () => {
    fs.mkdirSync(at('s'))
    const r = authorize(env.files.fx, rules, alice, 'users/alice/s', 'list')
    swap(at('s'))
    try { expect(code(() => readdirTypesPinned(r.abs))).toBe(`denied:${LINKED}`) } finally { unswap(at('s')) }
  })
})
