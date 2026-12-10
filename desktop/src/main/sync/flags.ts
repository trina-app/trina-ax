// The received-code flags of this computer, one per synced folder by its real path (plan "Received code and Always
// allow"; review of #1028 H3). Not per chat state: the same folder can be synced from two chats or projects, and a run
// from any chat (a subfolder chat, another project, the home-folder fallback) can reach it, so every run checks every
// flag whose folder is inside or above its working folder or a `cd` target (main/terminal.ts).
//
// One file in the app's user data (<user data>/folder-sync/flags.json, mode 0600), read fresh on every look and written
// whole (temp file and rename) on every change, so a flag is on disk before the received files are written and a look
// right before typing sees a flag set a moment ago (M4).
//
// - `files`: what came (at most 20 names; '*': the whole folder).
// - `heldBy`: the sync states (by key) that keep received code or deletes in the app's folder for this folder: the flag
//   never clears while any is held, since the held files are written later with no question.
import fs from 'node:fs'
import path from 'node:path'

export interface FolderFlag { at: string; files: string[]; heldBy: string[] }

const FILES_MAX = 20

export class FlagStore {
  constructor(readonly file: string) {}

  private read(): Record<string, FolderFlag> {
    try {
      const v = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, FolderFlag>
      if (v && typeof v === 'object' && !Array.isArray(v)) return v
    } catch {}
    return {}
  }

  private write(all: Record<string, FolderFlag>) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }

  /** The flag of one folder (its real path), or null. */
  get(root: string): FolderFlag | null {
    const f = this.read()[root]
    return f && Array.isArray(f.files) ? { at: f.at, files: [...f.files], heldBy: [...(f.heldBy ?? [])] } : null
  }

  /** Every flag (real path, flag). */
  all(): [string, FolderFlag][] {
    return Object.entries(this.read()).filter(([, f]) => f && Array.isArray(f.files)).map(([r, f]) => [r, { at: f.at, files: [...f.files], heldBy: [...(f.heldBy ?? [])] }])
  }

  /** Set (or add to) a folder's flag; on disk when this returns. */
  set(root: string, files: readonly string[], at: Date = new Date()) {
    const all = this.read()
    const had = all[root]
    all[root] = { at: at.toISOString(), files: [...new Set([...(had?.files ?? []), ...files])].slice(0, FILES_MAX), heldBy: had?.heldBy ?? [] }
    this.write(all)
  }

  /** A sync state (`key`) keeps held files for this folder, or no longer does. */
  setHeld(root: string, key: string, held: boolean) {
    const all = this.read()
    const f = all[root]
    if (!f) {
      if (!held) return
      // held code without a flag cannot be: the flag is set before anything is held; set it so it never clears early
      all[root] = { at: new Date().toISOString(), files: ['*'], heldBy: [key] }
    } else {
      const by = new Set(f.heldBy ?? [])
      if (held) by.add(key); else by.delete(key)
      if (by.size === (f.heldBy ?? []).length && [...by].every((k) => (f.heldBy ?? []).includes(k))) return
      f.heldBy = [...by]
    }
    this.write(all)
  }

  /** Clear a folder's flag. Never while something is held for it. True when it is clear now. */
  clear(root: string): boolean {
    const all = this.read()
    const f = all[root]
    if (!f) return true
    if (f.heldBy?.length) return false
    delete all[root]
    this.write(all)
    return true
  }
}
