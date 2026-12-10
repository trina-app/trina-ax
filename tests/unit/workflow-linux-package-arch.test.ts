// The Linux packages are built per processor on a runner of that processor: rpmbuild refuses a BuildArch of another
// processor ("No compatible architectures found for build"), so an aarch64 rpm made on an x86_64 runner (or the other
// way) stops the release (chrome-v0.12.5). This test reads every workflow job that runs
// `chrome-extension/local/package.ts linux` and checks that each --arch it packages matches the job's runner.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'

const DIR = path.resolve(import.meta.dir, '..', '..', '.github', 'workflows')
type Job = { 'runs-on'?: string; strategy?: { matrix?: { include?: Record<string, string>[] } & Record<string, unknown> }; steps?: { run?: string }[] }

/** the processor a GitHub-hosted Linux runner label has: ubuntu-…-arm is arm64, any other ubuntu-… is x64 */
export const runnerArch = (label: string): 'x64' | 'arm64' | null => (/^ubuntu-/.test(label) ? (/-arm$/.test(label) ? 'arm64' : 'x64') : null)

/** every (arch, runner) pair a job packages: matrix entries expand ${{ matrix.* }} */
export function packagings(job: Job): { arch: string; runner: string }[] {
  const runs = (job.steps ?? []).map((s) => s.run ?? '').filter((r) => /package\.ts linux/.test(r))
  if (!runs.length) return []
  const entries = job.strategy?.matrix?.include?.length ? job.strategy.matrix.include : [{}]
  const out: { arch: string; runner: string }[] = []
  for (const m of entries) {
    const sub = (t: string) => t.replace(/\$\{\{\s*matrix\.(\w+)\s*\}\}/g, (_, k: string) => String(m[k] ?? ''))
    const runner = sub(String(job['runs-on'] ?? ''))
    const env = Object.fromEntries((job.steps ?? []).flatMap((s) => Object.entries((s as { env?: Record<string, string> }).env ?? {})).map(([k, v]) => [k, sub(String(v))]))
    for (const r of runs) for (const a of sub(r).matchAll(/package\.ts linux --arch "?\$?\{?(\w+)\}?"?/g)) out.push({ arch: env[a[1]!] ?? a[1]!, runner })
  }
  return out
}

describe('Linux packages are built on a runner of their own processor', () => {
  const jobs = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).flatMap((f) => {
    const y = Bun.YAML.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) as { jobs?: Record<string, Job> }
    return Object.entries(y.jobs ?? {}).map(([name, job]) => ({ where: `${f} ${name}`, job }))
  })
  test('both processors are packaged, each once', () => {
    const all = jobs.flatMap((j) => packagings(j.job).map((p) => p.arch)).sort()
    expect(all).toEqual(['arm64', 'x64'])
  })
  for (const { where, job } of jobs) {
    const p = packagings(job)
    if (!p.length) continue
    test(where, () => {
      for (const { arch, runner } of p) expect(runnerArch(runner), `${where}: --arch ${arch} on ${runner}`).toBe(arch as 'x64' | 'arm64')
    })
  }
  test('a foreign processor is caught', () => {
    const job: Job = { 'runs-on': 'ubuntu-24.04', steps: [{ run: 'bun chrome-extension/local/package.ts linux --arch x64\nbun chrome-extension/local/package.ts linux --arch arm64' }] }
    expect(packagings(job).filter((x) => runnerArch(x.runner) !== x.arch)).toEqual([{ arch: 'arm64', runner: 'ubuntu-24.04' }])
  })
})
