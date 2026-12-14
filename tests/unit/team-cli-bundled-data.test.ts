// The team CLI catalog's data travels inside the server bundle (0.48.1-dev outage: catalog.ts read pins.json next to its
// source at run time, a release bundle has no such file, and every admin and AI call failed with ENOENT). This builds
// catalog.ts the way the server bundle is built, runs the built file from a folder with nothing else in it, and reads the
// pins and the lockfiles there; and no file under server/src/devenv/team-cli/ reads a file next to itself at run time.
import { afterAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const REPO = path.join(import.meta.dir, '../..')
const TEAM_CLI = path.join(REPO, 'server/src/devenv/team-cli')
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'team-cli-bundle-'))
afterAll(() => fs.rmSync(out, { recursive: true, force: true }))

describe('the team CLI catalog in a built bundle', () => {
  test('pins and lockfiles load from the built file alone (no source tree next to it)', async () => {
    const res = await Bun.build({ entrypoints: [path.join(TEAM_CLI, 'catalog.ts')], outdir: out, target: 'bun' })
    expect(res.success).toBe(true)
    // only the built output: no pins.json or locks/ beside it
    expect(fs.readdirSync(out).filter((f) => f.endsWith('.json') || f === 'locks')).toEqual([])
    const built = await import(path.join(out, 'catalog.js')) as typeof import('../../server/src/devenv/team-cli/catalog')
    const src = await import('../../server/src/devenv/team-cli/catalog')
    expect(built.pins()).toEqual(src.pins())
    for (const e of built.CATALOG) {
      expect(built.pinOf(e.id)?.version, e.id).toMatch(/^\d+\.\d+\.\d+$/)
      if (e.source.type !== 'npm') continue
      const files = built.LOCKFILES[e.id]
      expect(files?.lock, e.id).toBe(fs.readFileSync(path.join(TEAM_CLI, 'locks', e.id, 'package-lock.json'), 'utf8'))
      expect(files?.packageJson, e.id).toBe(fs.readFileSync(path.join(TEAM_CLI, 'locks', e.id, 'package.json'), 'utf8'))
    }
  })

  test('no file of the team CLI code reads a file next to its source at run time', () => {
    for (const f of fs.readdirSync(TEAM_CLI).filter((n) => n.endsWith('.ts'))) {
      const text = fs.readFileSync(path.join(TEAM_CLI, f), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')
      expect({ f, dir: /import\.meta\.(dir|dirname|url)/.test(text) }).toEqual({ f, dir: false })
    }
  })
})
