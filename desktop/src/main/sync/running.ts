// Does a terminal tab run a process now (not only its shell at the prompt)? For the folder sync's hold (plan "Hold
// received code while something runs in the folder", C2 of review 2) and for "send when the tab returns to its
// prompt". The terminal helper reports only the shell's process id, so the app looks at the process table:
//
// - macOS and Linux: one `ps` for all tabs. A tab runs something when its shell has a child process, in the
//   foreground or in the background (`npm run dev &` counts too). Prompt helpers that a shell keeps as its child
//   (powerlevel10k's gitstatusd) do not count.
// - Windows: one PowerShell query of Win32_Process for all tabs; conhost (the console host) does not count.
// - Fail closed: when the table cannot be read, every tab counts as running (received code waits).
import { execFile } from 'node:child_process'

/** Prompt helpers a shell keeps as its child while it waits at its prompt. */
const PROMPT_HELPERS = /^(gitstatusd|gitstatusd-\S+|conhost(\.exe)?|openconsole(\.exe)?)$/i

export interface ProcRow { pid: number; ppid: number; name: string }

/** Parse `ps -A -o pid=,ppid=,comm=` and the Windows query's "<pid> <ppid> <name>" lines. PowerShell ends its lines with
 * CRLF (Windows QA W2: the '\r' made every line fail, so no tab ever ran anything): any line end and any spaces or tabs
 * around the fields are taken. The name keeps its last path part ('/' or '\'). */
export function parsePs(out: string): ProcRow[] {
  const rows: ProcRow[] = []
  for (const line of out.split(/\r\n|\r|\n/)) {
    const m = /^\s*(\d+)\s+(\d+)(?:\s+(.*?))?\s*$/.exec(line)
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), name: (m[3] ?? '').split(/[\\/]/).pop() ?? '' })
  }
  return rows
}

/** The shells (by process id) that have a process under them, at any depth, that is not a prompt helper (a helper's own
 * children count: the whole tree is walked, review of #1028 C2). */
export function busyShells(rows: readonly ProcRow[], shells: readonly number[]): Set<number> {
  const kids = new Map<number, ProcRow[]>()
  for (const r of rows) if (r.pid !== r.ppid) { const k = kids.get(r.ppid); if (k) k.push(r); else kids.set(r.ppid, [r]) }
  const out = new Set<number>()
  for (const shell of shells) {
    const seen = new Set<number>([shell])
    const queue = [...(kids.get(shell) ?? [])]
    while (queue.length) {
      const r = queue.shift()!
      if (seen.has(r.pid)) continue
      seen.add(r.pid)
      if (!PROMPT_HELPERS.test(r.name)) { out.add(shell); break }
      queue.push(...(kids.get(r.pid) ?? []))
    }
  }
  return out
}

function run(cmd: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))))
  })
}

/** The process table (null: it could not be read). */
export async function processTable(platform: NodeJS.Platform = process.platform): Promise<ProcRow[] | null> {
  try {
    if (platform === 'win32') {
      const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }'], 15_000)
      return parsePs(out)
    }
    return parsePs(await run('ps', ['-A', '-o', 'pid=,ppid=,comm='], 5_000))
  } catch {
    return null
  }
}

/** Which of these shells run something now. Fail closed: all of them when the table cannot be read. */
export async function runningShells(shells: readonly number[], table: () => Promise<ProcRow[] | null> = processTable): Promise<Set<number>> {
  if (!shells.length) return new Set()
  const rows = await table()
  return rows ? busyShells(rows, shells) : new Set(shells)
}
