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
import { __setInPlaceFault, moveAt, registerTeamRoot, setBoundFiles, writeAt } from '../../server/src/policy/pinned'
import { bindFiles, unbindFiles } from '../../server/src/devenv/srt/runner'

const enc = (t: string) => new TextEncoder().encode(t)
/** what an open descriptor of the file shows (the inode a bind holds) */
const through = (fd: number) => { const b = Buffer.alloc(64); return b.subarray(0, fs.readSync(fd, b, 0, 64, 0)).toString() }

afterEach(() => { setBoundFiles(null); __setInPlaceFault(null); unbindFiles('run-a'); unbindFiles('run-b') })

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
  test('the bound inode moved to another place (a member\'s own folder; the trash and back elsewhere): a save there never reaches the run (security review of #1191)', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bound-leak-')))
    registerTeamRoot(root)
    try {
      writeAt(root, ['projects', 'q', 'index.html'], enc('public'), { createDirs: true })
      fs.mkdirSync(path.join(root, 'users', 'alice'), { recursive: true }); fs.mkdirSync(path.join(root, '.system', 'trash'), { recursive: true })
      const F = path.join(root, 'projects', 'q', 'index.html')
      // the shared chat's run binds the file (srt: by its path): what it reads is this inode
      const run = fs.openSync(F, 'r')
      const st = fs.statSync(F)
      bindFiles('run-a', { [F]: `${st.dev}:${st.ino}` })
      // alice moves it into her own folder (a rename: the inode goes with it) and saves secret content there
      moveAt(root, ['projects', 'q', 'index.html'], ['users', 'alice', 'secret.html'])
      writeAt(root, ['users', 'alice', 'secret.html'], enc('ALICE-SECRET'))
      expect(through(run)).toBe('public')
      expect(fs.readFileSync(path.join(root, 'users', 'alice', 'secret.html'), 'utf8')).toBe('ALICE-SECRET')
      fs.closeSync(run)
      // the trash and back to another place: the same
      writeAt(root, ['projects', 'q', 'index.html'], enc('public-2'), { createDirs: true })
      const run2 = fs.openSync(F, 'r')
      const st2 = fs.statSync(F)
      unbindFiles('run-a'); bindFiles('run-a', { [F]: `${st2.dev}:${st2.ino}` })
      moveAt(root, ['projects', 'q', 'index.html'], ['.system', 'trash', 'x1'])
      moveAt(root, ['.system', 'trash', 'x1'], ['users', 'alice', 'restored.html'])
      writeAt(root, ['users', 'alice', 'restored.html'], enc('ALICE-SECRET-2'))
      expect(through(run2)).toBe('public-2')
      fs.closeSync(run2)
      // a new file at the bound path (another inode) is not written in place either: the run keeps what it bound
      writeAt(root, ['projects', 'q', 'index.html'], enc('new-file'), { createDirs: true })
      expect(fs.readFileSync(F, 'utf8')).toBe('new-file')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
  test('a write that fails after the file was cut (ENOSPC, EIO): the save ends whole by a rename, nothing lost', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bound-fail-')))
    registerTeamRoot(root)
    try {
      writeAt(root, ['p', 'index.html'], enc('old-version'), { createDirs: true })
      const F = path.join(root, 'p', 'index.html')
      const st = fs.statSync(F)
      bindFiles('run-a', { [F]: `${st.dev}:${st.ino}` })
      let faults = 0
      __setInPlaceFault(() => { faults++; throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }) })
      writeAt(root, ['p', 'index.html'], enc('the-new-version-whole'))
      expect(faults).toBe(1)
      // the new bytes are there in full (a new inode: the rename), no temp file left
      expect(fs.readFileSync(F, 'utf8')).toBe('the-new-version-whole')
      expect(fs.statSync(F).ino).not.toBe(st.ino)
      expect(fs.readdirSync(path.dirname(F))).toEqual(['index.html'])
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
