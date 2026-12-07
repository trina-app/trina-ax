// A file a live run has bound by its own path keeps showing what the server saves later (QA 2026-12-07: in a shared
// project chat a dev server served hello-v1 after the AI saved hello-v2). A shared chat's run gets a folder that holds a
// folder some of its people may not open (a project's skills/ is one) entry by entry (srt/mounts.ts hideDeniedNames),
// and srt binds each entry by its own path: a bind keeps the inode it was made on, so a save by rename left the run on
// the old file. The server now writes such a file in place (policy/pinned.ts placeIn, setBoundFiles; the runner
// registers each run's file pins: srt/runner.ts bindFiles). The real bind: tests/linux/srt-axrun.ts P22.
import { afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { registerTeamRoot, setBoundFiles, writeAt } from '../../server/src/policy/pinned'
import { bindFiles, unbindFiles } from '../../server/src/devenv/srt/runner'

const enc = (t: string) => new TextEncoder().encode(t)
/** what an open descriptor of the file shows (the inode a bind holds) */
const through = (fd: number) => { const b = Buffer.alloc(64); return b.subarray(0, fs.readSync(fd, b, 0, 64, 0)).toString() }

afterEach(() => { setBoundFiles(null); unbindFiles('run-a'); unbindFiles('run-b') })

describe('a file bound by its own path', () => {
  test('a save by rename leaves the old inode; a bound file is written in its own inode', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bound-')))
    registerTeamRoot(root)
    try {
      writeAt(root, ['projects', 'q', 'index.html'], enc('hello-v1'), { createDirs: true })
      const F = path.join(root, 'projects', 'q', 'index.html')
      const held = fs.openSync(F, 'r')
      const ino = fs.statSync(F).ino
      // not bound: the save is a new inode, the held one still says v1 (what the run saw)
      writeAt(root, ['projects', 'q', 'index.html'], enc('hello-v2'))
      expect(through(held)).toBe('hello-v1')
      expect(fs.statSync(F).ino).not.toBe(ino)
      fs.closeSync(held)
      // bound (by the runner, from the run's pins): the save is in place, the held inode says v3
      const held2 = fs.openSync(F, 'r')
      const st = fs.statSync(F)
      bindFiles('run-a', { [F]: `${st.dev}:${st.ino}`, [path.dirname(F)]: `${fs.statSync(path.dirname(F)).dev}:${fs.statSync(path.dirname(F)).ino}` })
      writeAt(root, ['projects', 'q', 'index.html'], enc('hello-v3'))
      expect(through(held2)).toBe('hello-v3')
      expect(fs.statSync(F).ino).toBe(st.ino)
      // a shorter save leaves nothing of the longer one, and no temp file is left in the folder
      writeAt(root, ['projects', 'q', 'index.html'], enc('v4'))
      expect(fs.readFileSync(F, 'utf8')).toBe('v4')
      expect(fs.readdirSync(path.dirname(F))).toEqual(['index.html'])
      fs.closeSync(held2)
      // the run ended: saves are renames again
      unbindFiles('run-a')
      writeAt(root, ['projects', 'q', 'index.html'], enc('v5'))
      expect(fs.statSync(F).ino).not.toBe(st.ino)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
  test("only files are bound (a pinned folder is not), and each run's pins go with that run", () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bound2-')))
    registerTeamRoot(root)
    try {
      writeAt(root, ['p', 'a.html'], enc('a'), { createDirs: true })
      writeAt(root, ['p', 'b.html'], enc('b'), { createDirs: true })
      const A = path.join(root, 'p', 'a.html'), B = path.join(root, 'p', 'b.html')
      const id = (p: string) => { const s = fs.statSync(p); return `${s.dev}:${s.ino}` }
      const a = id(A), b = id(B)
      bindFiles('run-a', { [A]: a })
      bindFiles('run-b', { [B]: b })
      writeAt(root, ['p', 'a.html'], enc('a2')); writeAt(root, ['p', 'b.html'], enc('b2'))
      expect([id(A), id(B)]).toEqual([a, b])
      unbindFiles('run-a')
      writeAt(root, ['p', 'a.html'], enc('a3')); writeAt(root, ['p', 'b.html'], enc('b3'))
      expect(id(A)).not.toBe(a)
      expect(id(B)).toBe(b)
      // a folder among the pins binds nothing
      const dirOnly = id(path.join(root, 'p'))
      unbindFiles('run-b')
      bindFiles('run-a', { [path.join(root, 'p')]: dirOnly })
      const before = id(B)
      writeAt(root, ['p', 'b.html'], enc('b4'))
      expect(id(B)).not.toBe(before)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})
