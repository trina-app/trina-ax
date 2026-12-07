// The person's own Claude Code CLI sessions of a chat's linked folder, read-only, and a short summary of one
// (docs/decisions/20261207-continue-claude-session.md). The pure parser is shared/src/claude-session.ts; this is the
// file side: where the session files are, which belong to the folder, and reading them line by line with caps. No
// electron imports (tests/unit/claude-session.test.ts). The path is always built here from the folder, never taken
// from the server (docs/decisions/20261202-local-app-known-paths.md). Nothing here sends anything anywhere.
import fs from 'node:fs'
import path from 'node:path'
import { infoFromHead, newSummaryBuilder, projectSlug, CLAUDE_SESSION_LINE_MAX, type ClaudeSessionInfo, type ClaudeSessionSummary } from '@mycel/shared/claude-session'
import { SessionId } from '@mycel/shared/local-engine'

/** the start of a file read for its list entry and to confirm its folder */
const LIST_HEAD = 64 * 1024
/** the end of a file read for its newest title (the CLI writes the title line again as the session goes on) */
const LIST_TAIL = 16 * 1024
/** a summary reads the first 2 MB (the goal) and the last 6 MB (the end state) of a larger file */
const SUMMARY_HEAD = 2 * 1024 * 1024
const SUMMARY_TAIL = 6 * 1024 * 1024
const CHUNK = 64 * 1024

/** Claude Code's data folder: $CLAUDE_CONFIG_DIR when it is an absolute path, else <home>/.claude */
export function claudeDataDir(o: { env: NodeJS.ProcessEnv; home: string }): string {
  const set = o.env.CLAUDE_CONFIG_DIR?.trim()
  return set && path.isAbsolute(set) ? set : path.join(o.home, '.claude')
}

/**
 * The lines of bytes [start, end) of an open file, in order. A line longer than CLAUDE_SESSION_LINE_MAX is skipped
 * without being kept whole. `partialStart`: the range starts inside a line, whose rest is dropped; the last line is
 * kept only when the range ends at the end of the file (else it may be cut).
 */
async function readLines(fh: fs.promises.FileHandle, start: number, end: number, size: number, partialStart: boolean, onLine: (l: string) => void) {
  let parts: Buffer[] = []
  let len = 0
  let skipping = partialStart
  const flush = () => { if (!skipping && len) onLine(Buffer.concat(parts, len).toString('utf8')); parts = []; len = 0; skipping = false }
  const buf = Buffer.alloc(CHUNK)
  for (let pos = start; pos < end;) {
    const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, end - pos), pos)
    if (!bytesRead) break
    pos += bytesRead
    let from = 0
    for (;;) {
      const nl = buf.indexOf(10, from)
      const stop = nl === -1 || nl >= bytesRead ? bytesRead : nl
      if (!skipping) {
        if (len + stop - from > CLAUDE_SESSION_LINE_MAX) { skipping = true; parts = []; len = 0 }
        else if (stop > from) { parts.push(Buffer.from(buf.subarray(from, stop))); len += stop - from }
      }
      if (stop === bytesRead) break
      flush()
      from = stop + 1
    }
  }
  if (end >= size) flush()
}

async function realpathOr(p: string): Promise<string | null> {
  try { return await fs.promises.realpath(p) } catch { return null }
}

/** a session file of the folder's project dir: `<uuid>.jsonl`, a regular file (not a symlink), or null */
async function sessionFile(dir: string, name: string): Promise<{ id: string; file: string; size: number; mtimeMs: number } | null> {
  if (!name.endsWith('.jsonl')) return null
  const id = name.slice(0, -'.jsonl'.length)
  if (!SessionId.safeParse(id).success) return null
  const file = path.join(dir, name)
  try {
    const st = await fs.promises.lstat(file)
    return st.isFile() && !st.isSymbolicLink() ? { id, file, size: st.size, mtimeMs: st.mtimeMs } : null
  } catch { return null }
}

/** the file's first `cwd`, when its real path is the folder (slugs collide: `a_b` and `a-b`) */
async function inFolder(lines: string[], real: string): Promise<boolean> {
  for (const l of lines) {
    if (!l.includes('"cwd"')) continue
    let cwd: unknown
    try { cwd = (JSON.parse(l) as { cwd?: unknown })?.cwd } catch { continue }
    if (typeof cwd !== 'string' || !cwd) continue
    return ((await realpathOr(cwd)) ?? cwd) === real
  }
  return false
}

async function projectDir(folder: string, dataDir: string): Promise<{ real: string; dir: string } | null> {
  const real = await realpathOr(folder)
  return real ? { real, dir: path.join(dataDir, 'projects', projectSlug(real)) } : null
}

/** The folder's Claude Code sessions, newest first (at most `limit`, default 20). Never throws. */
export async function listClaudeSessions(folder: string, o: { dataDir: string; limit?: number }): Promise<ClaudeSessionInfo[]> {
  const limit = o.limit ?? 20
  try {
    const p = await projectDir(folder, o.dataDir)
    if (!p) return []
    let names: string[]
    try { names = await fs.promises.readdir(p.dir) } catch { return [] }
    const files = (await Promise.all(names.map((n) => sessionFile(p.dir, n)))).filter((f) => f !== null)
    files.sort((a, b) => b.mtimeMs - a.mtimeMs)
    const out: ClaudeSessionInfo[] = []
    for (const f of files) {
      if (out.length >= limit) break
      try {
        const fh = await fs.promises.open(f.file, 'r')
        try {
          const head: string[] = []
          await readLines(fh, 0, Math.min(LIST_HEAD, f.size), f.size, false, (l) => head.push(l))
          if (!(await inFolder(head, p.real))) continue
          const tail: string[] = []
          if (f.size > LIST_HEAD) await readLines(fh, Math.max(LIST_HEAD, f.size - LIST_TAIL), f.size, f.size, true, (l) => tail.push(l))
          out.push(infoFromHead({ id: f.id, lines: [...head, ...tail], sizeBytes: f.size, mtime: new Date(f.mtimeMs).toISOString() }))
        } finally { await fh.close() }
      } catch {}
    }
    return out
  } catch { return [] }
}

/** The summary of the folder's session `id`, or null when there is no such session of this folder. Never throws. */
export async function summarizeClaudeSession(folder: string, id: string, o: { dataDir: string }): Promise<ClaudeSessionSummary | null> {
  if (!SessionId.safeParse(id).success) return null
  try {
    const p = await projectDir(folder, o.dataDir)
    if (!p) return null
    const f = await sessionFile(p.dir, `${id}.jsonl`)
    if (!f) return null
    const fh = await fs.promises.open(f.file, 'r')
    try {
      const head: string[] = []
      await readLines(fh, 0, Math.min(LIST_HEAD, f.size), f.size, false, (l) => head.push(l))
      if (!(await inFolder(head, p.real))) return null
      const b = newSummaryBuilder({ id, folder: p.real })
      const big = f.size > SUMMARY_HEAD + SUMMARY_TAIL
      if (!big) await readLines(fh, 0, f.size, f.size, false, (l) => b.line(l))
      else {
        await readLines(fh, 0, SUMMARY_HEAD, f.size, false, (l) => b.line(l))
        await readLines(fh, f.size - SUMMARY_TAIL, f.size, f.size, true, (l) => b.line(l))
      }
      const s = b.finish()
      return big ? { ...s, truncated: true } : s
    } finally { await fh.close() }
  } catch { return null }
}
