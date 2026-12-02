// files/search.ts runRg in the team folder: on Linux one ripgrep per root, from the root opened without a link
// (docs/AGENTS/plan/20261202-0711-files-search-pinned.md). The answers are those of one ripgrep run from the team root:
// the same paths (team paths), exclusions, a root that is a file, counts and --json records. A root that is a link now
// gives nothing. The race itself: tests/security/files-search-race.test.ts.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { makeEnv } from '../lib/env'
import { excludeArgs, RG_BASE, runRg } from '../../server/src/files/search'
import { pinnedMode } from '../../server/src/policy/pinned'

const env = makeEnv('unit-search-pinned-roots')
const team = env.files.fx.root
const rg = env.files.cfg.rg
const w = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(team, rel)), { recursive: true }); fs.writeFileSync(path.join(team, rel), text) }
w('users/alice/q/a.md', 'needle one\n')
w('users/alice/q/hide/b.md', 'needle hidden\n')
w('users/alice/q/c.txt', 'nothing\n')
w('shared/pin/d.md', 'needle shared\nneedle again\n')
w('shared/opts/o.md', 'a -g b\nc --glob d\ne -- f\ng -e h\n')

async function run(args: string[], roots: string[], sep: '\n' | '\0' = '\0') {
  const recs: string[] = []
  const r = await runRg(rg, [...args, '--', ...roots], team, sep, (x) => { recs.push(x) }, 20_000)
  // callers strip ripgrep's leading ./ (a run from the team root itself prints it)
  return { recs: recs.map((x) => x.replace(/^\n/, '').replace(/^\.\//, '')).sort(), code: r.code, err: r.err }
}

describe('one ripgrep per root answers as one run from the team root', () => {
  test('the mode is the descriptor walk on Linux', () => { if (process.platform === 'linux') expect(pinnedMode()).toBe('linux') })
  test('file lists: team paths, the exclusions kept below their root', async () => {
    const r = await run(['--files', '--null', ...RG_BASE, ...excludeArgs(['users/alice/q/hide'])], ['users/alice/q', 'shared/pin'])
    expect(r.recs).toEqual(['shared/pin/d.md', 'users/alice/q/a.md', 'users/alice/q/c.txt'])
  })
  test('a root that is a file, and the team root itself', async () => {
    expect((await run(['--files', '--null', ...RG_BASE], ['shared/pin/d.md'])).recs).toEqual(['shared/pin/d.md'])
    const all = await run(['--files', '--null', ...RG_BASE, '--glob', '*.md', ...excludeArgs(['users/alice/q/hide'])], ['.'])
    expect(all.recs.filter((x) => /needle|q\/|pin\//.test(x))).toEqual(['shared/pin/d.md', 'users/alice/q/a.md'])
  })
  test('matches, counts and --json records name team paths; the exit code is that of one run', async () => {
    const m = await run(['--files-with-matches', '--null', ...RG_BASE, '-e', 'needle'], ['users/alice/q', 'shared/pin/d.md'])
    expect(m.recs).toEqual(['shared/pin/d.md', 'users/alice/q/a.md', 'users/alice/q/hide/b.md'])
    expect(m.code).toBe(0)
    const c = await run(['--count-matches', '--with-filename', '--null', ...RG_BASE, '-e', 'needle'], ['shared/pin', 'users/alice/q/c.txt'], '\n')
    expect(c.recs).toEqual(['shared/pin/d.md\u00002'])
    const j = await run(['--json', ...RG_BASE, '-e', 'needle'], ['shared/pin/d.md'], '\n')
    const paths = j.recs.map((x) => JSON.parse(x)).filter((x) => x.type === 'match').map((x) => x.data.path.text)
    expect(paths).toEqual(['shared/pin/d.md', 'shared/pin/d.md'])
    expect((await run(['--files-with-matches', '--null', ...RG_BASE, '-e', 'nowhere'], ['users/alice/q', 'shared/pin'])).code).toBe(1)
  })
  test('a pattern that reads like an option or the separator is a pattern (-g, --glob, --, -e)', async () => {
    const lines = async (pat: string) => {
      const j = await run(['--json', ...RG_BASE, '-F', '-e', pat], ['shared/opts', 'shared/pin'], '\n')
      expect(j.code).toBe(0)
      return j.recs.map((x) => JSON.parse(x)).filter((x) => x.type === 'match').map((x) => `${x.data.path.text}:${x.data.lines.text.trim()}`)
    }
    expect(await lines('-g')).toEqual(['shared/opts/o.md:a -g b', 'shared/opts/o.md:c --glob d'])
    expect(await lines('--glob')).toEqual(['shared/opts/o.md:c --glob d'])
    expect(await lines('--')).toEqual(['shared/opts/o.md:c --glob d', 'shared/opts/o.md:e -- f'])
    expect(await lines('-e')).toEqual(['shared/opts/o.md:g -e h'])
    // --name=value forms too
    const m = await run(['--files-with-matches', '--null', ...RG_BASE, '-F', '--regexp=--', '--glob=*.md'], ['shared'])
    expect(m.recs).toEqual(['shared/opts/o.md'])
  })
  test('a root that is a link now is not searched, and says so (Linux); one that is gone is nothing', async () => {
    fs.symlinkSync('../../shared/pin', path.join(team, 'users/alice/lnk'))
    try {
      const r = await run(['--files', '--null', ...RG_BASE], ['users/alice/lnk/', 'shared/pin'])
      if (process.platform === 'linux') {
        expect(r.recs).toEqual(['shared/pin/d.md'])
        expect(r.code).toBe(2)
        expect(r.err).toContain('root not searched: users/alice/lnk')
      }
    } finally { fs.unlinkSync(path.join(team, 'users/alice/lnk')) }
    const gone = await run(['--files', '--null', ...RG_BASE], ['users/alice/none', 'shared/pin'])
    expect(gone.recs).toEqual(['shared/pin/d.md'])
    if (process.platform === 'linux') expect(gone.err).toBe('')
  })
  test('an option the team-folder search does not know is refused, never guessed (Linux)', async () => {
    if (process.platform !== 'linux') return
    const r = await run(['--files', '--null', '--some-new-option', 'x'], ['shared/pin'])
    expect(r.code).toBe(2)
    expect(r.err).toContain('--some-new-option')
    expect(r.recs).toEqual([])
  })
})
