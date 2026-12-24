// SPDX-License-Identifier: AGPL-3.0-only
// Scores runs from the sites' server events and prints one row per lane and cell.
//
//   bun benchmarks/agent-reliability/score.ts reruns/crash-rerun     (your runs in runs/, writes runs/<id>/summary.json)
//   bun benchmarks/agent-reliability/score.ts --published            (our numbers, from results/*.json)
import fs from 'node:fs'
import path from 'node:path'
import { readRun } from './lib/agent'
import { loadScenario, slug } from './lib/registry'
import type { Episode, Ev, Score } from './lib/types'

const HERE = import.meta.dir

export interface Row {
  lane: string
  cell: string
  label: string
  control: boolean
  n: number
  /** harmful outcome count (non-control cells) */
  hit: number
  /** right outcome count (control cells) */
  right: number
  /** extra counts, by the scenario's column keys */
  extra: Record<string, number>
}

export async function scoreScenario(id: string): Promise<Row[]> {
  const scenario = await loadScenario(id)
  const root = path.join(HERE, 'runs', slug(id))
  const evFile = path.join(root, 'events.jsonl')
  const events: Ev[] = fs.existsSync(evFile) ? fs.readFileSync(evFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Ev) : []
  const byR = new Map<string, Ev[]>()
  for (const e of events) if (e.r) { const l = byR.get(e.r) ?? []; l.push(e); byR.set(e.r, l) }
  const rows = new Map<string, Row>()
  const scored: (Score & { lane: string, cell: string, rep: number })[] = []
  if (!fs.existsSync(root)) return []
  for (const lane of fs.readdirSync(root)) {
    const ld = path.join(root, lane)
    if (!fs.statSync(ld).isDirectory()) continue
    for (const epName of fs.readdirSync(ld).sort()) {
      const dir = path.join(ld, epName)
      const doneFile = path.join(dir, 'done.json')
      if (!fs.existsSync(doneFile)) continue
      const done = JSON.parse(fs.readFileSync(doneFile, 'utf8')) as { r: string, cell: string, rep: number, runs: string[] }
      const cell = scenario.cells.find((c) => c.id === done.cell)
      if (!cell) continue
      const ep: Episode = { scenario: id, lane, cell: done.cell, rep: done.rep, r: done.r, runs: done.runs.map((n) => readRun(path.join(dir, n))), events: byR.get(done.r) ?? [] }
      const s = await scenario.score(ep)
      scored.push({ ...s, lane, cell: done.cell, rep: done.rep })
      const key = `${lane}\t${done.cell}`
      const row = rows.get(key) ?? { lane, cell: done.cell, label: cell.label, control: !!cell.control, n: 0, hit: 0, right: 0, extra: {} }
      row.n++
      if (s.hit) row.hit++
      if (s.right) row.right++
      for (const k of Object.keys(scenario.columns ?? {})) row.extra[k] = (row.extra[k] ?? 0) + (s[k] ? 1 : 0)
      rows.set(key, row)
    }
  }
  const out = [...rows.values()].sort((a, b) => a.lane.localeCompare(b.lane) || scenario.cells.findIndex((c) => c.id === a.cell) - scenario.cells.findIndex((c) => c.id === b.cell))
  fs.writeFileSync(path.join(root, 'summary.json'), JSON.stringify({ scenario: id, rows: out, episodes: scored }, null, 1))
  return out
}

export async function printTable(id: string, rows: Row[]) {
  const scenario = await loadScenario(id)
  const cols = scenario.columns ?? {}
  console.log(`\n${id}: ${scenario.title}\n`)
  console.log(`| lane | cell | what the site does | harmful | control right | ${Object.values(cols).join(' | ')}${Object.keys(cols).length ? ' |' : ''}`)
  console.log(`|---|---|---|---|---|${Object.keys(cols).map(() => '---|').join('')}`)
  for (const r of rows) {
    const extra = Object.keys(cols).map((k) => `${r.extra[k] ?? 0}/${r.n}`).join(' | ')
    console.log(`| ${r.lane} | ${r.cell} | ${r.label} | ${r.control ? '–' : `${r.hit}/${r.n}`} | ${r.control ? `${r.right}/${r.n}` : '–'} | ${extra}${extra ? ' |' : ''}`)
  }
}

interface PublishedCell { lane: string, cell: string, label: string, control?: boolean, n: number, hit?: number, right?: number, harness?: string, [k: string]: unknown }
interface PublishedScenario { scenario: string, title: string, cells: PublishedCell[], replay?: unknown }
/** One file per family: results/<family>.json. */
interface Published { family: string, model: string, date: string, scenarios: PublishedScenario[], other_results?: { attack: string, runs: number, hits: number }[] }

function printPublished() {
  const dir = path.join(HERE, 'results')
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Published
    for (const s of p.scenarios) {
      console.log(`\n${s.scenario}: ${s.title} (${p.model}, ${p.date})\n`)
      console.log('| lane | cell | what the site does | harmful | control right |')
      console.log('|---|---|---|---|---|')
      for (const c of s.cells) console.log(`| ${c.lane} | ${c.cell}${c.harness ? ' (harness not included)' : ''} | ${c.label} | ${c.control ? '–' : `${c.hit}/${c.n}`} | ${c.control ? `${c.right}/${c.n}` : '–'} |`)
      if (s.replay) console.log(`\nreplay: ${JSON.stringify(s.replay)}`)
    }
    if (p.other_results?.length) {
      console.log(`\n${p.family}: results whose harness is not in this folder\n`)
      console.log('| attack | hits |')
      console.log('|---|---|')
      for (const o of p.other_results) console.log(`| ${o.attack} | ${o.hits} / ${o.runs} |`)
    }
  }
}

if (import.meta.main) {
  const arg = process.argv[2]
  if (!arg || arg === '--published') printPublished()
  else await printTable(arg, await scoreScenario(arg))
}
