// Folders named like a chat's project or title, offered by the folder question on the run card (docs/AGENTS/plan/
// 20261206-0939-terminal-pane-run-ui.md "Plan review"). The app looks, never the AI, and only at folder names, never
// inside a file; nothing of it leaves the computer.
// Only places that need no permission: ~/Projects, ~/dev, ~/code, ~/work, ~/src, ~/GitHub, ~/source/repos (and their
// lower-case forms). Desktop and Documents only on Windows and Linux: on a Mac reading them asks for permission. On Linux
// the Desktop and Documents names come from ~/.config/user-dirs.dirs (they are in the person's language). Each place is
// read two levels deep with file types (no stat per entry), never following a link or a junction, staying on the
// place's own device; hidden folders, node_modules, Library and AppData are skipped. A place whose real path leaves the
// home folder (a link to another disk) or is a cloud app's folder is skipped too. Read without blocking the main process
// (review L7), about 300 ms in all, cached a minute.
import { readFileSync } from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'

const PLACES = ['Projects', 'projects', 'dev', 'Dev', 'code', 'Code', 'work', 'Work', 'src', 'GitHub', 'github', 'Developer', join('source', 'repos')]
const SKIP = new Set(['node_modules', 'Library', 'AppData', 'Applications', 'Pictures', 'Music', 'Movies', 'Videos', 'vendor', 'dist', 'build', 'target'])
const cache = new Map<string, { at: number; found: string[] }>()

/** Desktop and Documents in the person's language on Linux (XDG user dirs), else their English names */
export function linuxUserDirs(home: string, text?: string): string[] {
  let t = text
  if (t === undefined) {
    try { t = readFileSync(join(home, '.config', 'user-dirs.dirs'), 'utf8') } catch { t = '' }
  }
  const out: string[] = []
  for (const key of ['XDG_DESKTOP_DIR', 'XDG_DOCUMENTS_DIR']) {
    const m = new RegExp(`^${key}="\\$HOME/([^"\\n]+)"`, 'm').exec(t)
    if (m && !m[1]!.includes('..')) out.push(m[1]!)
  }
  return out.length ? out : ['Desktop', 'Documents']
}

/** the words of a name: lower case, letters and digits of any script, at least 2 characters */
export function nameWords(name: string): string[] {
  return name.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2)
}

/** How well a folder's name fits the names: 2 the same words, 1 one long word of them in it, 0 not at all. */
export function nameScore(folder: string, names: string[]): number {
  const f = nameWords(folder).join('')
  if (!f) return 0
  let best = 0
  for (const n of names) {
    const w = nameWords(n)
    if (!w.length) continue
    if (w.join('') === f) return 2
    if (w.some((x) => x.length >= 3 && f.includes(x))) best = 1
  }
  return best
}

/** The folders (absolute paths) whose names fit `names`, best first, at most `max`. `skip`: places and folders never
 * offered (a cloud app's folder, the app's data: main/terminal.ts). */
export async function suggestFolders(names: string[], home: string, o: { platform?: NodeJS.Platform; budgetMs?: number; max?: number; now?: () => number; skip?: (path: string) => boolean } = {}): Promise<string[]> {
  const clean = names.map((n) => n.trim()).filter(Boolean)
  if (!clean.length) return []
  const platform = o.platform ?? process.platform
  const now = o.now ?? Date.now
  const key = `${home}\n${clean.join('\n')}`
  const had = cache.get(key)
  if (had && now() - had.at < 60_000) return had.found
  const places = [...PLACES, ...(platform === 'darwin' ? [] : platform === 'linux' ? linuxUserDirs(home) : ['Desktop', 'Documents'])]
  const until = now() + (o.budgetMs ?? 300)
  const hits: { path: string; score: number; depth: number }[] = []
  const seen = new Set<string>()
  const inHome = (p: string) => p === home || p.startsWith(home.endsWith(sep) ? home : home + sep)
  const walk = async (dir: string, dev: number, depth: number): Promise<void> => {
    if (depth > 2 || now() > until) return
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const d of entries) {
      if (now() > until) return
      // a link or a junction is never followed (Node reports a junction as a link)
      if (!d.isDirectory() || d.isSymbolicLink() || d.name.startsWith('.') || SKIP.has(d.name)) continue
      const path = join(dir, d.name)
      let st
      try { st = await stat(path) } catch { continue }
      if (st.dev !== dev || seen.has(path) || o.skip?.(path)) continue
      seen.add(path)
      const score = nameScore(d.name, clean)
      if (score) hits.push({ path, score, depth })
      await walk(path, dev, depth + 1)
    }
  }
  for (const p of places) {
    // its real path, in the folder's own case (Projects and projects are one folder on a Mac or Windows); a place that
    // is a link out of the home folder or a cloud app's folder is not looked at
    let dir: string
    let st
    try { dir = await realpath(join(home, p)); st = await stat(dir) } catch { continue }
    if (!st.isDirectory() || seen.has(dir) || !inHome(dir) || o.skip?.(dir)) continue
    seen.add(dir)
    await walk(dir, st.dev, 1)
  }
  const found = hits.sort((a, b) => b.score - a.score || a.depth - b.depth || a.path.localeCompare(b.path)).slice(0, o.max ?? 4).map((h) => h.path)
  cache.set(key, { at: now(), found })
  return found
}

/** tests: forget what was looked at */
export function clearFolderSuggestions() {
  cache.clear()
}
