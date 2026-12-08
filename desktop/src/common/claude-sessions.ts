// The person's own Claude Code CLI sessions of a chat's linked folder, read-only, and a short summary of one
// (docs/decisions/20261207-continue-claude-session.md). The pure parser is shared/src/claude-session.ts; this is the
// file side: where the session files are, which belong to the folder, and reading them line by line with caps. No
// electron imports (tests/unit/claude-session.test.ts). The path is always built here from the folder, never taken
// from the server (docs/decisions/20261202-local-app-known-paths.md). Nothing here sends anything anywhere.
import fs from 'node:fs'
import path from 'node:path'
import { infoFromHead, newSummaryBuilder, projectSlug, CLAUDE_SESSION_LINE_MAX, type ClaudeSessionInfo, type ClaudeSessionSummary, type RecentClaudeSession } from '@mycel/shared/claude-session'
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

async function headOf(fh: fs.promises.FileHandle, size: number): Promise<string[]> {
  const head: string[] = []
  await readLines(fh, 0, Math.min(LIST_HEAD, size), size, false, (l) => head.push(l))
  return head
}

/** the list entry of a file whose head was read (and its end, for the newest title) */
async function infoOf(fh: fs.promises.FileHandle, f: { id: string; size: number; mtimeMs: number }, head: string[]): Promise<ClaudeSessionInfo> {
  const tail: string[] = []
  if (f.size > LIST_HEAD) await readLines(fh, Math.max(LIST_HEAD, f.size - LIST_TAIL), f.size, f.size, true, (l) => tail.push(l))
  return infoFromHead({ id: f.id, lines: [...head, ...tail], sizeBytes: f.size, mtime: new Date(f.mtimeMs).toISOString() })
}

/** The real folder a session file belongs to, from its own first `cwd` (docs/decisions/20261208-claude-session-home.md):
 * an absolute path that is a folder now, whose slug is the name of the project dir the file is in (so the file really
 * is that folder's); null for anything else, and for a sub-agent's (sidechain) file. */
async function folderOfHead(head: string[], dirName: string): Promise<string | null> {
  for (const l of head) {
    if (!l.includes('"cwd"')) continue
    let o: { cwd?: unknown; isSidechain?: unknown }
    try { o = JSON.parse(l) as typeof o } catch { continue }
    if (!o || typeof o.cwd !== 'string' || !o.cwd) continue
    if (o.isSidechain === true || !path.isAbsolute(o.cwd)) return null
    const real = await realpathOr(o.cwd)
    if (!real || projectSlug(real) !== dirName) return null
    try { return (await fs.promises.stat(real)).isDirectory() ? real : null } catch { return null }
  }
  return null
}

/** a real path with the home folder shown as `~` */
async function homeShort(real: string, home: string): Promise<string> {
  for (const h of new Set([home, (await realpathOr(home)) ?? home])) {
    const base = h.replace(/[\\/]+$/, '')
    if (!base) continue
    if (real === base) return '~'
    if (real.startsWith(base + path.sep)) return `~${real.slice(base.length)}`
  }
  return real
}

/** the project dirs under `<dataDir>/projects` (real folders only, never a symlink) */
async function projectDirs(dataDir: string): Promise<{ name: string; dir: string }[]> {
  const root = path.join(dataDir, 'projects')
  try {
    return (await fs.promises.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.isSymbolicLink()).map((d) => ({ name: d.name, dir: path.join(root, d.name) }))
  } catch { return [] }
}

/**
 * The person's recent Claude Code sessions from any folder, started in the CLI in a terminal, newest first (the Home list;
 * docs/decisions/20261208-claude-session-home.md): only `<uuid>.jsonl` files changed in the last `sinceMs` (48 h), whose
 * own first `cwd` is a folder there now that the project dir is named after. Metadata (stat) first; only the heads of
 * recent files are read. Stops at `limit` (8) or after `budgetMs` (1.5 s). Read-only; never throws.
 */
export async function listRecentClaudeSessions(o: { dataDir: string; home: string; sinceMs?: number; limit?: number; now?: number; budgetMs?: number }): Promise<RecentClaudeSession[]> {
  const limit = o.limit ?? 8
  const since = (o.now ?? Date.now()) - (o.sinceMs ?? 48 * 3600_000)
  const started = Date.now()
  const over = () => Date.now() - started > (o.budgetMs ?? 1500)
  const out: RecentClaudeSession[] = []
  try {
    const found: { id: string; file: string; size: number; mtimeMs: number; name: string }[] = []
    for (const d of await projectDirs(o.dataDir)) {
      if (over()) break
      let names: string[]
      try { names = await fs.promises.readdir(d.dir) } catch { continue }
      for (const f of await Promise.all(names.map((n) => sessionFile(d.dir, n)))) if (f && f.mtimeMs >= since) found.push({ ...f, name: d.name })
    }
    found.sort((a, b) => b.mtimeMs - a.mtimeMs)
    for (const f of found) {
      if (out.length >= limit || over()) break
      try {
        const fh = await fs.promises.open(f.file, 'r')
        try {
          const head = await headOf(fh, f.size)
          const real = await folderOfHead(head, f.name)
          if (!real) continue
          const info = await infoOf(fh, f, head)
          // only sessions started in the CLI in a terminal (docs/decisions/20261208-claude-sessions-terminal-only.md)
          if (info.source !== 'cli') continue
          out.push({ ...info, folderName: path.basename(real) || real, folderPath: await homeShort(real, o.home) })
        } finally { await fh.close() }
      } catch {}
    }
  } catch {}
  return out
}

/** A session found by its id alone, and its real folder taken from the session's own first `cwd` (the same checks as
 * the Home list); null when there is none. The caller never names a path. Never throws. */
export async function findClaudeSession(id: string, o: { dataDir: string }): Promise<{ folder: string; info: ClaudeSessionInfo } | null> {
  if (!SessionId.safeParse(id).success) return null
  try {
    for (const d of await projectDirs(o.dataDir)) {
      const f = await sessionFile(d.dir, `${id}.jsonl`)
      if (!f) continue
      const fh = await fs.promises.open(f.file, 'r')
      try {
        const head = await headOf(fh, f.size)
        const folder = await folderOfHead(head, d.name)
        if (folder) return { folder, info: await infoOf(fh, f, head) }
      } finally { await fh.close() }
    }
  } catch {}
  return null
}

async function projectDir(folder: string, dataDir: string): Promise<{ real: string; dir: string } | null> {
  const real = await realpathOr(folder)
  return real ? { real, dir: path.join(dataDir, 'projects', projectSlug(real)) } : null
}

/** The folder's Claude Code sessions started in the CLI in a terminal, newest first (at most `limit`, default 20).
 * Never throws. */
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
          const head = await headOf(fh, f.size)
          if (!(await inFolder(head, p.real))) continue
          const info = await infoOf(fh, f, head)
          // only sessions started in the CLI in a terminal: an SDK program's or another app's runs flood the list
          // (docs/decisions/20261208-claude-sessions-terminal-only.md)
          if (info.source !== 'cli') continue
          out.push(info)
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
      const head = await headOf(fh, f.size)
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
