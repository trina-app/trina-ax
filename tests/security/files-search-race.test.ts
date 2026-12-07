// ripgrep and a folder swapped for a link above the searched folder (docs/AGENTS/plan/20261202-0711-files-search-
// pinned.md). alice searches users/alice/d/sub while a command of hers exchanges users/alice/d with a link to
// ../../groups/finance over and over (one atomic exchange each time). groups/finance/sub holds a finance file with the
// same name as alice's own users/alice/d/sub/notes.md, so a name check after the search cannot tell the two apart.
// Linux: ripgrep searches from the folder opened without a link (files/search.ts runRg): no finance line, ever.
// macOS keeps ripgrep's own walk by name (this window stays there; the other uses are pinned).
// Fixture: alice = marketing; groups/finance is finance's only (CANARY-FIN-7731).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { raceBudget } from '../lib/race-budget'
import { makeCApp, type CApp } from '../lib/c-app'

let A: CApp
let flipper: ChildProcess | null = null
const CANARY = 'CANARY-FIN-7731'

beforeAll(async () => { A = await makeCApp('sec-files-search-race') })
afterAll(async () => { flipper?.kill('SIGKILL'); await A.close() })

test.skipIf(process.platform !== 'linux')('a folder above the searched one swapped for a link: ripgrep never searches the other group\'s folder', async () => {
  const fin = path.join(A.team, 'groups/finance/sub')
  fs.mkdirSync(fin, { recursive: true })
  fs.writeFileSync(path.join(fin, 'notes.md'), `margin ${CANARY}\n`)
  const d = path.join(A.team, 'users/alice/d')
  fs.mkdirSync(path.join(d, 'sub'), { recursive: true })
  fs.writeFileSync(path.join(d, 'sub/notes.md'), 'margin alice own\n')
  const lnk = d + '.lnk'
  fs.symlinkSync('../../groups/finance', lnk)
  flipper = spawn(process.execPath, [path.join(import.meta.dir, '../lib/swap-flipper.ts'), d, lnk], { stdio: 'ignore' })

  const files = A.ctx.files
  let ok = 0, leaked = 0
  // keep racing until both outcomes were seen often enough (a slow runner needs longer than a quick one), at most 40 s
  const MIN_OK = 6
  const budget = raceBudget()
  while (budget.keepGoing(ok >= MIN_OK)) {
    const ctx = A.toolCtx('alice')
    for (const mode of ['content', 'files_with_matches', 'count'] as const) {
      try {
        const r = await files.grep(ctx, { pattern: 'margin|CANARY', path: 'users/alice/d/sub', output_mode: mode })
        ok++
        if (JSON.stringify(r).includes(CANARY)) leaked++
        // count: alice's file has one line; finance's would say the same, so only content can show the canary
      } catch { /* the path was a link at the check: refused */ }
    }
    try { const r = await files.glob(ctx, { pattern: '**/*.md', path: 'users/alice/d/sub' }); ok++; if (JSON.stringify(r).includes(CANARY)) leaked++ } catch {}
  }
  flipper.kill('SIGKILL')
  await new Promise((r) => flipper!.once('exit', r))
  flipper = null
  // the race ran: some uses went through while it was the folder
  expect(ok).toBeGreaterThanOrEqual(MIN_OK)
  expect(leaked).toBe(0)
}, 60_000)
