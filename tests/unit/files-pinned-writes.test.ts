// Team-file writes through a held parent folder (server/src/policy/pinned.ts): each primitive, on every way the server
// can reach the disk (the bun:ffi shim; on Linux the /proc/self/fd fallback; the macOS path fallback).
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  __useBackendForTests, teamWritesMode, mkdirAt, moveAt, openDir, removeTreeAt, rmdirAt, unlinkAt, writeAt, writeIn, CHANGED,
} from '../../server/src/policy/pinned'
import { Denied } from '../../server/src/policy/errors'

const kinds = (['ffi', 'maclib', 'procfd', 'path'] as const).filter((k) => (k !== 'procfd' || process.platform === 'linux') && (k !== 'maclib' || process.platform === 'darwin'))
const roots: string[] = []
const fresh = () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dirfd-')))
  roots.push(base)
  fs.mkdirSync(path.join(base, 'team', 'users', 'alice', 'a'), { recursive: true })
  fs.mkdirSync(path.join(base, 'outside'))
  return { team: path.join(base, 'team'), outside: path.join(base, 'outside') }
}
afterEach(() => __useBackendForTests(null))
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }) })

test('the shim is what this platform uses (no silent fallback on Linux or macOS)', () => {
  __useBackendForTests(null)
  expect(teamWritesMode()).toEqual({ kind: 'ffi', reason: null })
})

for (const kind of kinds) describe(`backend ${kind}`, () => {
  test('writes, replaces, refuses a create over an existing name, and leaves no temp file', () => {
    __useBackendForTests(kind)
    const { team } = fresh()
    writeAt(team, ['users', 'alice', 'a', 'f.txt'], Buffer.from('one'))
    writeAt(team, ['users', 'alice', 'a', 'f.txt'], Buffer.from('two'))
    expect(fs.readFileSync(path.join(team, 'users/alice/a/f.txt'), 'utf8')).toBe('two')
    expect((fs.statSync(path.join(team, 'users/alice/a/f.txt')).mode & 0o777).toString(8)).toBe('600')
    expect(() => writeAt(team, ['users', 'alice', 'a', 'f.txt'], Buffer.from('3'), { noReplace: true })).toThrow(expect.objectContaining({ code: 'EEXIST' }))
    expect(fs.readdirSync(path.join(team, 'users/alice/a'))).toEqual(['f.txt'])
  })

  test('makes missing parents with mode 0700', () => {
    __useBackendForTests(kind)
    const { team } = fresh()
    writeAt(team, ['users', 'alice', 'x', 'y', 'f'], Buffer.from('1'), { createDirs: true })
    expect((fs.statSync(path.join(team, 'users/alice/x/y')).mode & 0o777).toString(8)).toBe('700')
  })

  for (const depth of [1, 2, 3]) test(`refuses a link at depth ${depth} for every kind of change`, () => {
    __useBackendForTests(kind)
    const { team, outside } = fresh()
    fs.mkdirSync(path.join(outside, 'a'), { recursive: true })
    fs.writeFileSync(path.join(outside, 'a', 'keep'), 'k')
    // the link sits at users (1), users/alice (2) or users/alice/a (3)
    const segs = ['users', 'alice', 'a'].slice(0, depth)
    const real = path.join(team, ...segs)
    fs.renameSync(real, real + '-moved')
    fs.symlinkSync(depth === 3 ? path.join(outside, 'a') : outside, real)
    const p = ['users', 'alice', 'a']
    const denied = (fn: () => void) => expect(fn).toThrow(Denied)
    denied(() => writeAt(team, [...p, 'f'], Buffer.from('x')))
    denied(() => mkdirAt(team, [...p, 'd']))
    denied(() => unlinkAt(team, [...p, 'keep']))
    denied(() => rmdirAt(team, [...p, 'd']))
    denied(() => moveAt(team, ['users', 'f'], [...p, 'f']))
    denied(() => removeTreeAt(team, [...p, 'keep']))
    expect(fs.readdirSync(path.join(outside, 'a')).sort()).toEqual(['keep'])
  })

  test('moves between held folders, refuses an existing target when asked, removes a tree without following its links', () => {
    __useBackendForTests(kind)
    const { team, outside } = fresh()
    fs.writeFileSync(path.join(outside, 'keep'), 'k')
    writeAt(team, ['users', 'alice', 'a', 'f'], Buffer.from('1'))
    mkdirAt(team, ['users', 'alice', 'b'])
    moveAt(team, ['users', 'alice', 'a', 'f'], ['users', 'alice', 'b', 'g'], { noReplace: true })
    expect(fs.readFileSync(path.join(team, 'users/alice/b/g'), 'utf8')).toBe('1')
    writeAt(team, ['users', 'alice', 'a', 'f'], Buffer.from('2'))
    expect(() => moveAt(team, ['users', 'alice', 'a', 'f'], ['users', 'alice', 'b', 'g'], { noReplace: true })).toThrow(expect.objectContaining({ code: 'EEXIST' }))
    // a tree with a link to outside and a deep folder
    fs.mkdirSync(path.join(team, 'users/alice/b/deep/er'), { recursive: true })
    fs.writeFileSync(path.join(team, 'users/alice/b/deep/er/x'), 'x')
    fs.symlinkSync(outside, path.join(team, 'users/alice/b/deep/link'))
    removeTreeAt(team, ['users', 'alice', 'b'])
    expect(fs.existsSync(path.join(team, 'users/alice/b'))).toBe(false)
    expect(fs.readdirSync(outside)).toEqual(['keep'])
    // gone already: nothing to do
    removeTreeAt(team, ['users', 'alice', 'b'])
  })

  test('removes a tree deeper than it walks at once (300 levels), holding no descriptor per level', () => {
    const { team } = fresh()
    let p = path.join(team, 'users', 'alice', 'deep')
    for (let i = 0; i < 300; i++) p = path.join(p, 'd')
    fs.mkdirSync(p, { recursive: true })
    fs.writeFileSync(path.join(p, 'f'), 'x')
    __useBackendForTests(kind)
    removeTreeAt(team, ['users', 'alice', 'deep'])
    expect(fs.readdirSync(path.join(team, 'users', 'alice')).sort()).toEqual(['a'])
  })

  test('missing parents: unlink with missingOk does nothing, mkdir and rmdir say ENOENT, a link on the way stays refused', () => {
    __useBackendForTests(kind)
    const { team, outside } = fresh()
    unlinkAt(team, ['.system', 'history', '2026-01', 'gone'], { missingOk: true })
    expect(() => mkdirAt(team, ['users', 'nobody', 'd'])).toThrow(expect.objectContaining({ code: 'ENOENT' }))
    expect(() => rmdirAt(team, ['users', 'nobody', 'd'])).toThrow(expect.objectContaining({ code: 'ENOENT' }))
    fs.symlinkSync(outside, path.join(team, 'users', 'bob'))
    expect(() => unlinkAt(team, ['users', 'bob', 'x'], { missingOk: true })).toThrow(Denied)
  })

  test('a held folder that moved after it was opened is refused, and the write is taken back', () => {
    __useBackendForTests(kind)
    const { team } = fresh()
    const d = openDir(team, ['users', 'alice', 'a'])
    try {
      fs.renameSync(path.join(team, 'users/alice/a'), path.join(team, 'users/alice/a2'))
      expect(() => writeIn(d, 'f', Buffer.from('x'))).toThrow(CHANGED)
    } finally { d.close() }
    expect(fs.readdirSync(path.join(team, 'users/alice/a2'))).toEqual([])
  })
})
