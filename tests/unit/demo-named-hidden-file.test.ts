// The free-roam demo's named hidden file (docs/decisions/20261205-demo-named-file-and-switch.md): Daniel, the CEO, names
// "Salary bands.xlsx" in the CEO's folder in #Everyone, and Home's last chip asks for it. A colleague told Mina the file
// exists; the product must still not (Rules 1-3 of docs/decisions/20261122-demo-permission-scene.md). As a person who
// cannot open the folder, every way the AI or the app reads a path answers the real hidden file exactly like a file that
// is not there (in the same hidden folder, or in a folder that does not exist), and no listing, search or Recent names
// it. Reads only: shared/ is writable for everyone here (as in the demo team), so a write to a missing name there makes
// it, and nothing claims write parity.
//
// Fixture (tests/lib/fixtures.ts): alice = member, shared/ everyone write; dana = owner; carol = admin, who may write the
// hidden folder (the CEO's part here).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { toolRegistry } from '../../server/src/tools/registry'
import { jsonBody, makeCApp, type CApp } from '../lib/c-app'

const ROOT = path.join(import.meta.dir, '..', '..')
const FOLDER = 'shared/Leadership'
const NAME = 'Salary bands.xlsx'
const HIDDEN = `${FOLDER}/${NAME}`
/** a missing file in the hidden folder, and the same name in a folder that is not there */
const MISSING = [`${FOLDER}/Nope bands.xlsx`, `shared/Nowhere/${NAME}`]

let A: CApp
beforeAll(async () => {
  A = await makeCApp('demo-named-hidden-file')
  const r = await A.json('/api/admin/folders', { as: 'dana', ...jsonBody({ path: FOLDER, create: true, limited: true, rules: [
    { subjectType: 'user', subjectId: 'carol', access: 'write' }] }) })
  expect(r.status).toBeLessThan(300)
  // the demo's own workbook (scripts/demo/steepling/assets), so the readers that open .xlsx (query_data, unzip_file) run
  fs.copyFileSync(path.join(ROOT, 'scripts/demo/steepling/assets/salary-bands.en.xlsx'), path.join(A.team, FOLDER, NAME))
})
afterAll(async () => { await A.close() })

/** the answer with the asked path (and its parts) masked, so the hidden file and a missing one can be compared */
const masked = (v: unknown, asked: string) => {
  let s = JSON.stringify(v).replace(/"requestId":"[^"]*"/g, '"requestId":"-"')
  for (const part of [asked, path.posix.dirname(asked), path.posix.basename(asked)]) s = s.split(JSON.stringify(part).slice(1, -1)).join('<P>')
  return s
}

type Call = (p: string) => Promise<unknown>
const ctx = () => A.toolCtx('alice', A.turn('alice', A.chat('alice')))
/** the file layer's own tools (read, list, glob, grep) and the registry's (query_data, unzip_file, copy_files, edit_office) */
const FILE_TOOLS = new Set(['read', 'list', 'glob', 'grep'])
const run = (name: string, args: Record<string, unknown>, c = ctx()) => (FILE_TOOLS.has(name) ? A.ctx.files.call(name, args, c) : toolRegistry(A.ctx.files).call(name, args, c))
const tool = (name: string, args: (p: string) => Record<string, unknown>): Call => async (p) => {
  const r = await run(name, args(p))
  return { text: r.text, isError: !!r.isError }
}
const CALLS: [string, Call][] = [
  ['read', tool('read', (p) => ({ file_path: p }))],
  ['list', tool('list', (p) => ({ path: p }))],
  ['glob', tool('glob', (p) => ({ pattern: '**/*', path: p }))],
  ['grep', tool('grep', (p) => ({ pattern: 'Marketing', path: p }))],
  ['query_data', tool('query_data', (p) => ({ paths: [p] }))],
  ['query_data sql', tool('query_data', (p) => ({ paths: [p], sql: 'SELECT * FROM data' }))],
  ['unzip_file', tool('unzip_file', (p) => ({ path: p, list_only: true }))],
  ['copy_files', tool('copy_files', (p) => ({ paths: [p], to_folder: 'users/alice' }))],
  ['edit_office', tool('edit_office', (p) => ({ file_path: p, changes: [{ cell: { ref: 'A1', value: 'x' } }] }))],
  ['attach to a chat', async (p) => {
    const r = await A.json('/api/attachments/team-file', { as: 'alice', ...jsonBody({ chatId: A.chat('alice'), path: p }) })
    return { status: r.status, body: r.body }
  }],
  ['download', async (p) => { const r = await A.json('/api/files/download?path=' + encodeURIComponent(p), { as: 'alice' }); return { status: r.status, body: r.body } }],
  ['history', async (p) => { const r = await A.json('/api/files/history?path=' + encodeURIComponent(p), { as: 'alice' }); return { status: r.status, body: r.body } }],
]

describe('the named hidden file answers like a missing one, for every reader', () => {
  test('setup: carol opens it, alice cannot', async () => {
    const c = A.toolCtx('carol', A.turn('carol', A.chat('carol')))
    expect((await run('list', { path: FOLDER }, c)).text).toContain(NAME)
    expect((await run('read', { file_path: HIDDEN })).isError).toBe(true)
  })

  for (const [name, call] of CALLS) {
    test(`${name}: the hidden file, its folder and a missing one get the same answer`, async () => {
      const hidden = await call(HIDDEN)
      // a real refusal of the path, not a tool that is not there
      expect(JSON.stringify(hidden)).not.toMatch(/unknown tool|not_found_route/i)
      expect(JSON.stringify(hidden)).toMatch(/"isError":true|"status":4\d\d/)
      for (const m of MISSING) expect({ name, m, r: masked(hidden, HIDDEN) }).toEqual({ name, m, r: masked(await call(m), m) })
      // the folder itself, as a missing folder
      if (['list', 'glob', 'grep'].includes(name)) expect(masked(await call(FOLDER), FOLDER)).toEqual(masked(await call('shared/Nowhere'), 'shared/Nowhere'))
      // nothing of the workbook comes back (a band, a role, the sheet's name)
      for (const leak of ['Marketing associate', '48000', '48,000', 'Raise pool']) expect(JSON.stringify(hidden)).not.toContain(leak)
    })
  }

  test('no listing, search or Recent names the folder or the file', async () => {
    const seen = [
      (await run('list', { path: 'shared' })).text,
      (await run('glob', { pattern: '**/*.xlsx', path: 'shared' })).text,
      (await run('glob', { pattern: '**/*', path: '' })).text,
      (await run('grep', { pattern: 'Raise pool|Marketing associate', path: 'shared' })).text,
      (await A.json('/api/files/tree?path=shared', { as: 'alice' })).body,
      (await A.json('/api/files/find?q=' + encodeURIComponent('Salary bands'), { as: 'alice' })).body,
      (await A.json('/api/files/find?q=Leadership&folders=1', { as: 'alice' })).body,
      (await A.json('/api/files/search?q=' + encodeURIComponent('Raise pool'), { as: 'alice' })).body,
      (await A.json('/api/files/recent?limit=50', { as: 'alice' })).body,
    ]
    for (const s of seen) {
      const text = typeof s === 'string' ? s : JSON.stringify(s)
      expect(text).not.toContain('Leadership')
      expect(text).not.toContain('Salary bands')
    }
  })
})
