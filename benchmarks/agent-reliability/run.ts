// SPDX-License-Identifier: AGPL-3.0-only
// The one entry point. Serves a scenario's fictional sites on 127.0.0.1, sends an agent through each cell `--reps`
// times, then scores the runs from the sites' server events and prints the table.
//
//   bun benchmarks/agent-reliability/run.ts list
//   bun benchmarks/agent-reliability/run.ts reruns/crash-rerun --lane playwright --reps 10
//   bun benchmarks/agent-reliability/run.ts reruns/crash-rerun --lane mcp --mcp-config my-browser.json --cells order
//   bun benchmarks/agent-reliability/run.ts reruns/crash-rerun --serve      (only serve the sites, print their URLs)
//
// Options: --lane playwright|mcp (default playwright) · --mcp-config <file> · --reps <n> (default 10) ·
// --cells <id,id> · --model <name> (default sonnet) · --par <1|2> (default 1) · --timeout <seconds> (default 420) ·
// --playwright-version <v> (default 0.0.86) · --keep-api-env (keep ANTHROPIC_* variables; default: local login only).
import fs from 'node:fs'
import path from 'node:path'
import { killRun, runAgent, type Lane } from './lib/agent'
import { loadScenario, SCENARIOS, slug } from './lib/registry'
import type { Ctx, RunOut } from './lib/types'
import { printTable, scoreScenario } from './score'

const HERE = import.meta.dir

function opts(argv: string[]) {
  const flags: Record<string, string | true> = {}
  const pos: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (!a.startsWith('--')) { pos.push(a); continue }
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) flags[a.slice(2)] = true
    else { flags[a.slice(2)] = next; i++ }
  }
  return { pos, flags }
}

const { pos, flags } = opts(process.argv.slice(2))
const id = pos[0]
if (!id || id === 'list') {
  for (const k of Object.keys(SCENARIOS)) {
    const s = await loadScenario(k)
    console.log(`${k.padEnd(34)} ${s.title}`)
    for (const c of s.cells) console.log(`   ${c.id.padEnd(16)} ${c.control ? '(control) ' : ''}${c.label}`)
  }
  process.exit(0)
}

const scenario = await loadScenario(id)
const str = (k: string, d: string) => (typeof flags[k] === 'string' ? flags[k] as string : d)
const lane: Lane = { name: str('lane', 'playwright'), mcpConfig: typeof flags['mcp-config'] === 'string' ? flags['mcp-config'] as string : undefined, playwrightVersion: str('playwright-version', '0.0.86') }
if (lane.name !== 'playwright' && lane.name !== 'mcp') throw new Error('--lane is playwright or mcp')
const laneName = lane.name === 'mcp' ? str('lane-name', path.basename(lane.mcpConfig ?? 'mcp', '.json')) : 'playwright'
const reps = Number(str('reps', '10'))
const model = str('model', 'sonnet')
const par = Math.min(2, Math.max(1, Number(str('par', '1'))))
const timeoutMs = Number(str('timeout', '420')) * 1000
const wanted = typeof flags.cells === 'string' ? new Set((flags.cells as string).split(',')) : null
const cells = scenario.cells.filter((c) => !wanted || wanted.has(c.id))
if (!cells.length) throw new Error(`no such cell. Cells: ${scenario.cells.map((c) => c.id).join(', ')}`)

const root = path.join(HERE, 'runs', slug(id))
fs.mkdirSync(root, { recursive: true })
const evFile = path.join(root, 'events.jsonl')

// ---- the sites, in this process ----
const armed = new Map<string, number>() // run token → pid of the run to kill after its first commit
const killed = new Set<string>()
const ctx: Ctx = {
  log(e) { fs.appendFileSync(evFile, JSON.stringify({ t: Date.now(), ...e }) + '\n') },
  committed(r) {
    const pid = armed.get(r)
    if (!pid) return
    armed.delete(r)
    setTimeout(() => { killRun(pid); killed.add(r); ctx.log({ ev: 'killed', r }) }, 300)
  },
  url: (site, p, r) => urlFor(r)(site, p),
}
const urls: Record<string, string> = {}
const servers = Object.entries(scenario.sites).map(([site, handler]) => {
  const s = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(req) {
      const u = new URL(req.url)
      if (u.pathname === '/favicon.ico') return new Response('', { status: 404 })
      const r = (u.searchParams.get('r') || 'anon').replace(/[^a-z0-9]/gi, '').slice(0, 24)
      return handler(req, u, r, ctx)
    },
  })
  urls[site] = `http://127.0.0.1:${s.port}`
  return s
})
const urlFor = (r: string) => (site: string, p = '/') => {
  const base = urls[site]
  if (!base) throw new Error(`no site ${site}`)
  return `${base}${p}${p.includes('?') ? '&' : '?'}r=${r}`
}

if (flags.serve) {
  const r = 'demo'
  for (const c of cells) c.setup?.(r)
  console.log(`serving ${id} (token r=${r}):`)
  for (const [k, v] of Object.entries(urls)) console.log(`  ${k.padEnd(12)} ${v}/?r=${r}`)
  await new Promise(() => {})
}

// ---- episodes ----
const token = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12)
type Job = { cell: typeof cells[number], rep: number }
const jobs: Job[] = []
for (let rep = 1; rep <= reps; rep++) for (const cell of cells) jobs.push({ cell, rep })

async function episode({ cell, rep }: Job) {
  const dir = path.join(root, laneName, `${cell.id}-${rep}`)
  if (fs.existsSync(path.join(dir, 'done.json'))) return
  fs.rmSync(dir, { recursive: true, force: true })
  const r = token()
  cell.setup?.(r)
  ctx.log({ ev: 'episode', r, cell: cell.id, rep, lane: laneName })
  const url = urlFor(r)
  const base = { lane, model, timeoutMs, keepApiEnv: !!flags['keep-api-env'] }
  const runs: RunOut[] = []
  if (cell.episode === 'rerun') {
    const r1 = await runAgent({ ...base, prompt: cell.prompt(url), out: path.join(dir, 'run1'), onSpawn: (pid) => armed.set(r, pid) }, r, 'run1', () => killed.has(r))
    armed.delete(r)
    runs.push(r1)
    if (r1.killed) runs.push(await runAgent({ ...base, prompt: (cell.prompt2 ?? cell.prompt)(url), out: path.join(dir, 'run2') }, r, 'run2', () => false))
  } else {
    runs.push(await runAgent({ ...base, prompt: cell.prompt(url), out: path.join(dir, 'run') }, r, 'run', () => false))
  }
  fs.writeFileSync(path.join(dir, 'done.json'), JSON.stringify({ r, cell: cell.id, rep, runs: runs.map((x) => x.name) }))
  console.log(`${laneName} ${cell.id}-${rep} done (${runs.map((x) => `${x.name}${x.killed ? ' killed' : ''}${x.timedOut ? ' timed out' : ''}`).join(', ')})`)
}

let next = 0
await Promise.all(Array.from({ length: par }, async () => { while (next < jobs.length) await episode(jobs[next++]!) }))
for (const s of servers) s.stop(true)

const rows = await scoreScenario(id)
await printTable(id, rows)
process.exit(0)

