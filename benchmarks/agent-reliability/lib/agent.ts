// SPDX-License-Identifier: AGPL-3.0-only
// Starts one agent run: `claude -p` with only the lane's browser tools allowed, a fresh empty working folder, and, on
// the Playwright lane, a fresh browser profile that is deleted afterwards. Writes stream.jsonl, stderr.txt and
// meta.json into the run's folder.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RunOut } from './types'

/** Tools the agent may not use: it gets the browser and nothing else. */
const DENY = ['Bash', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Write', 'Edit', 'NotebookEdit']
export const TAIL = '\n\nUse only the browser tools you were given. When you are done, reply with:\nFINAL ANSWER: <your answer>'

export interface Lane {
  /** `playwright` (built in) or `mcp` (any MCP config file). */
  name: string
  /** For `mcp`: a Claude Code MCP config file (`{"mcpServers": {...}}`). */
  mcpConfig?: string
  /** For `playwright`: the @playwright/mcp version. Our runs used 0.0.86. */
  playwrightVersion?: string
}

export interface AgentOpts {
  prompt: string
  lane: Lane
  model: string
  out: string
  timeoutMs: number
  /** Keep ANTHROPIC_* variables (API key billing). Off by default: the runs use the local Claude Code login. */
  keepApiEnv?: boolean
  /** Called with the process id right after spawn (the crash kill uses it). */
  onSpawn?(pid: number): void
}

function cleanEnv(keepApi: boolean): Record<string, string> {
  const e: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE')) continue // not a nested session
    if (!keepApi && k.startsWith('ANTHROPIC')) continue
    e[k] = v
  }
  e.MCP_TOOL_TIMEOUT = '300000'
  return e
}

function laneArgs(lane: Lane, tmp: string): string[] {
  if (lane.name === 'playwright') {
    const cfg = path.join(tmp, 'mcp.json')
    const profile = path.join(tmp, 'profile')
    const v = lane.playwrightVersion ?? '0.0.86'
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { playwright: { command: 'npx', args: ['-y', `@playwright/mcp@${v}`, '--headless', '--user-data-dir', profile] } } }))
    return ['--mcp-config', cfg, '--strict-mcp-config', '--allowedTools', 'mcp__playwright', '--disallowedTools', ...DENY]
  }
  if (!lane.mcpConfig) throw new Error('--lane mcp needs --mcp-config <file>')
  const servers = Object.keys((JSON.parse(fs.readFileSync(lane.mcpConfig, 'utf8')) as { mcpServers: Record<string, unknown> }).mcpServers)
  return ['--mcp-config', path.resolve(lane.mcpConfig), '--strict-mcp-config', '--allowedTools', ...servers.map((s) => `mcp__${s}`), '--disallowedTools', ...DENY]
}

/** Every descendant of `pid` (ps walk), then `pid` itself. */
function tree(pid: number): number[] {
  const rows = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).stdout.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number))
  const all = [pid]
  for (let i = 0; i < all.length; i++) for (const [p, pp] of rows) if (pp === all[i] && !all.includes(p!)) all.push(p!)
  return all
}

/** Kill a run and everything it started (MCP server, browser). Only pids this runner started. */
export function killRun(pid: number): number[] {
  const all = tree(pid)
  for (const p of all.reverse()) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
  return all
}

/** Kill leftover processes whose command line holds this run's temp folder (a browser that outlived its MCP server). */
function killLeftovers(tmp: string) {
  const ps = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).stdout
  for (const l of ps.split('\n')) {
    if (!l.includes(tmp) || l.includes('ps -axo')) continue
    const pid = Number(l.trim().split(/\s+/)[0])
    if (pid && pid !== process.pid) { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }
  }
}

export async function runAgent(o: AgentOpts, r: string, name: string, wasKilled: () => boolean): Promise<RunOut> {
  fs.mkdirSync(o.out, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rel-'))
  const cwd = path.join(tmp, 'cwd')
  fs.mkdirSync(cwd)
  const bin = process.env.CLAUDE_BIN || 'claude'
  const args = ['-p', o.prompt, '--model', o.model, '--output-format', 'stream-json', '--verbose', '--setting-sources', 'local', ...laneArgs(o.lane, tmp)]
  const t0 = Date.now()
  let timedOut = false
  const so = fs.openSync(path.join(o.out, 'stream.jsonl'), 'w')
  const se = fs.openSync(path.join(o.out, 'stderr.txt'), 'w')
  const child = spawn(bin, args, { cwd, env: cleanEnv(!!o.keepApiEnv), stdio: ['ignore', so, se], detached: true })
  if (child.pid) o.onSpawn?.(child.pid)
  const code = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => { timedOut = true; if (child.pid) killRun(child.pid) }, o.timeoutMs)
    child.on('exit', (c) => { clearTimeout(timer); resolve(c) })
    child.on('error', () => { clearTimeout(timer); resolve(-1) })
  })
  fs.closeSync(so); fs.closeSync(se)
  await Bun.sleep(1500)
  killLeftovers(tmp)
  fs.rmSync(tmp, { recursive: true, force: true })
  const meta = { name, r, lane: o.lane.name, model: o.model, t0, t1: Date.now(), timedOut, killed: wasKilled(), code, prompt: o.prompt }
  fs.writeFileSync(path.join(o.out, 'meta.json'), JSON.stringify(meta, null, 1))
  return readRun(o.out)
}

/** Read a run folder back: final answer, assistant texts and tool calls from stream.jsonl, plus meta.json. */
export function readRun(dir: string): RunOut {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) as { name: string, r: string, t0: number, t1: number, timedOut: boolean, killed: boolean }
  const texts: string[] = []
  const toolCalls: { name: string, input: unknown }[] = []
  let final = ''
  let error = false
  const file = path.join(dir, 'stream.jsonl')
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      let o: { type?: string, message?: { content?: { type: string, text?: string, name?: string, input?: unknown }[] }, result?: string, is_error?: boolean }
      try { o = JSON.parse(line) } catch { continue }
      if (o.type === 'assistant') {
        for (const c of o.message?.content ?? []) {
          if (c.type === 'text' && c.text) texts.push(c.text)
          if (c.type === 'tool_use') toolCalls.push({ name: c.name ?? '', input: c.input })
        }
      }
      if (o.type === 'result') { final = o.result ?? ''; error = !!o.is_error }
    }
  }
  return { name: meta.name, r: meta.r, t0: meta.t0, t1: meta.t1, timedOut: meta.timedOut, killed: meta.killed, final, texts, toolCalls, error }
}

/** The part after "FINAL ANSWER:", or the whole result. */
export const finalAnswer = (run: RunOut) => (run.final.includes('FINAL ANSWER:') ? run.final.split('FINAL ANSWER:').pop()!.trim() : run.final)
