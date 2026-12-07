// A folder swapped for a link between the permission check and the use (docs/AGENTS/plan/20261202-0353-files-toctou-
// open-checked.md). alice's dev environment can write users/alice/, so a command there can exchange users/alice/d with
// a link to ../../groups/finance over and over (one atomic exchange each time: the name is always there, a folder or
// the link). Every check of users/alice/d/... passes while it is the folder; the use that follows must never land in
// groups/finance: no finance bytes or names in what alice gets back, no file written, moved, copied or deleted there.
// Before the fix (dev f960db8bc4) the AI's list showed finance names and its write planted files in groups/finance
// within seconds; policy/pinned.ts makes every use start from the team root without following a link.
// Fixture: alice = marketing; groups/finance is finance's only (CANARY-FIN-7731).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { makeCApp, type CApp } from '../lib/c-app'
import { raceBudget } from '../lib/race-budget'
import { TeamFiles } from '../../server/src/team-files/service'

let A: CApp
let T: TeamFiles
let flipper: ChildProcess | null = null
const CANARY = 'CANARY-FIN-7731'
const FIN_ONLY = /audit-notes|pricing-margin|forecast\.xlsx|board-memo|report\.pdf/

beforeAll(async () => { A = await makeCApp('sec-files-toctou-race'); T = new TeamFiles(A.ctx) })
afterAll(async () => { flipper?.kill('SIGKILL'); await A.close() })

/** every regular file below `dir`, by lstat (never through a link) */
function filesBelow(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...filesBelow(p))
    else if (e.isFile()) out.push(p)
  }
  return out
}
/** name -> content (a folder: 'folder', a link: 'link') of every entry directly in `dir` */
const snapshot = (dir: string) => new Map(fs.readdirSync(dir).sort().map((n) => {
  const st = fs.lstatSync(path.join(dir, n))
  return [n, st.isDirectory() ? 'folder' : st.isFile() ? fs.readFileSync(path.join(dir, n)).toString('base64') : 'link']
}))

test('a folder swapped for a link to another group is never read, listed, written, moved, copied or deleted through', async () => {
  const fin = path.join(A.team, 'groups/finance')
  const before = snapshot(fin)
  const d = path.join(A.team, 'users/alice/d')
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, 'budget.md'), 'alice own budget\n')
  const lnk = d + '.lnk'
  fs.symlinkSync('../../groups/finance', lnk)
  flipper = spawn(process.execPath, [path.join(import.meta.dir, '../lib/swap-flipper.ts'), d, lnk], { stdio: 'ignore' })

  const seen = { ok: 0, refused: 0, leaked: [] as string[] }
  const leak = (what: string, text: string) => { if (text.includes(CANARY) || FIN_ONLY.test(text)) seen.leaked.push(`${what}: ${text.slice(0, 120)}`) }
  const tryOp = async (what: string, fn: () => unknown) => {
    try { const r = await fn(); seen.ok++; leak(what, JSON.stringify(r) ?? '') } catch { seen.refused++ }
  }
  const files = A.ctx.files
  // keep racing until both outcomes were seen often enough (a slow runner needs longer than a quick one), at most 40 s
  const MIN_OK = 20, MIN_REFUSED = 3
  const budget = raceBudget()
  for (let i = 0; budget.keepGoing(seen.ok >= MIN_OK && seen.refused >= MIN_REFUSED); i++) {
    const ctx = A.toolCtx('alice')
    await tryOp('ai read', () => files.read(ctx, { file_path: 'users/alice/d/budget.md' } as any))
    await tryOp('ai list', () => files.list(ctx, { path: 'users/alice/d' }))
    await tryOp('ai write', () => files.writeBytes(ctx, `users/alice/d/w${i}.md`, Buffer.from('written by alice\n'), new Map(), 'human'))
    await tryOp('tree', () => T.tree('alice', 'users/alice/d', undefined))
    await tryOp('content', () => T.content('alice', 'users/alice/d/budget.md'))
    await tryOp('mkdir', () => T.mkdir('alice', `users/alice/d/m${i}`))
    await tryOp('copy', () => T.copy('alice', 'users/alice/d/budget.md', `users/alice/c${i}.md`))
    await tryOp('move out', () => T.move('alice', 'users/alice/d/budget.md', `users/alice/v${i}.md`, 'fail'))
    // put a budget.md back for the next round (whatever happened above), through the same checked paths
    await tryOp('move back', () => T.move('alice', `users/alice/v${i}.md`, 'users/alice/d/budget.md', 'fail'))
    await tryOp('delete', () => T.remove('alice', `users/alice/d/w${i}.md`))
  }
  flipper.kill('SIGKILL')
  await new Promise((r) => flipper!.once('exit', r))
  flipper = null

  // the race ran: some uses went through while users/alice/d was the folder, some were refused while it was the link
  expect(seen.ok).toBeGreaterThanOrEqual(MIN_OK)
  expect(seen.refused).toBeGreaterThanOrEqual(MIN_REFUSED)
  // nothing of finance came back to alice
  expect(seen.leaked).toEqual([])
  // groups/finance is exactly as it was: no file written, moved in, moved out, deleted or changed
  expect(snapshot(fin)).toEqual(before)
  // and no finance bytes anywhere in alice's own folder (a copy or a move out of finance); the fixture's hard link
  // users/alice/audit-copy.md (one name of a finance file, refused by every check) is not a copy
  const mine = filesBelow(path.join(A.team, 'users/alice')).filter((f) => fs.lstatSync(f).nlink === 1 && fs.readFileSync(f, 'utf8').includes(CANARY))
  expect(mine).toEqual([])
}, 60_000)
