// The folder sync's state on this computer, one file per synced folder in the app's user data (never in the synced
// folder). Written whole to a temp file and renamed (mode 0600), so a crash leaves the old or the new state.
//
// - `files`: the manifest, what this computer last synced (path -> size, times, inode, sha256). A file whose sha256
//   differs from its entry is a local edit not sent yet: a receive never writes over it (it writes a copy beside it).
// - `sent`: the last sha256 this computer sent for each path. A received file with exactly that hash is this computer's
//   own echo; any other received byte change sets the received-code flag (C1).
// - The received-code flag is not here: it is kept per folder by real path for every chat and project (flags.ts).
// - `held`: received code kept in the app's folder while a process runs in or around the synced folder (C2);
//   `heldDeletes`: received deletes kept the same way.
// - `receiving`: the receive journal: the files a receive is writing now. After a crash, a file listed here whose hash
//   is the journal's goes into the manifest as received, not sent back as a local edit.
// - `again`: received files that could not be written (a locked or read-only file, no permission, a full disk). Their
//   bytes wait in the app's folder and are written at the next receive; until then the path is never sent (its local
//   bytes are older than the team's, so sending them would undo a teammate's change).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { FlagStore } from './flags'

export interface FileMark {
  size: number; mtimeMs: number; ctimeMs: number; ino: number; sha256: string
  /** the executable bit the team has (received): a Windows computer sends it back as it came */
  x?: boolean
}

export interface HeldFile { path: string; sha256: string; exec: boolean }

export interface SyncState {
  v: 1
  /** the synced folder on the team server (POST /api/sync/link) */
  syncId: string | null
  /** the team folder, for the lines on the pane ("Projects/Promo") */
  folder: string
  /** the folder on this computer (its real path when it was linked) */
  root: string
  /** the point this computer's files are based on (null: nothing received yet) */
  head: string | null
  /** false: read only on the team; this computer only receives */
  canSend: boolean
  /** the first send or the both-sides question was answered (plan "First send asks once") */
  linked: boolean
  files: Record<string, FileMark>
  sent: Record<string, string>
  held: HeldFile[]
  /** received deletes kept while a process runs in or around the folder: done when nothing runs */
  heldDeletes: string[]
  receiving: { path: string; sha256: string }[]
  /** received files not written yet (see the header): tried again at every receive, never sent meanwhile */
  again: HeldFile[]
  /** subfolders with their own access, left out */
  leftOut: string[]
  /** media and large files on the team (never downloaded by themselves): listed on the pane */
  media: { path: string; size: number; sha256: string }[]
  /** files here the team no longer has after its history started again (a receive counted from the start): kept on this
   * computer, never sent as new, never deleted (docs/decisions/20261204-r2-sync-followup.md) */
  localOnly: string[]
  /** paths the team refused by their names (a send's bad_path naming them), with the sha256 refused: not sent again
   * until they change, listed meanwhile */
  refusedNames: Record<string, string>
  /** the paths of refusedNames the team refused as another spelling of a name (two names that are one on a Mac or
   * Windows): listed with the case line, not the bad-name line */
  clashNames: string[]
  /** paths whose text conflict waits for the AI's combine, as the last sync learnt them (the team's changes list, or a
   * send's conflicts with an older server): every sync reports them, so runs are held and the pane says so */
  combine: string[]
  lastSync: number | null
}

export const emptyState = (root: string): SyncState => ({ v: 1, syncId: null, folder: '', root, head: null, canSend: true, linked: false, files: {}, sent: {}, held: [], heldDeletes: [], receiving: [], again: [], leftOut: [], media: [], localOnly: [], refusedNames: {}, clashNames: [], combine: [], lastSync: null })

/** The store of one person's synced folders in one team (`dir`: <user data>/folder-sync). */
export class SyncStore {
  /** the received-code flags of every synced folder (by real path) */
  readonly flags: FlagStore
  constructor(readonly dir: string) {
    this.flags = new FlagStore(path.join(dir, 'flags.json'))
  }

  /** the file of one synced folder: by team, person, project and folder (a hash: no names on disk) */
  private file(key: string): string {
    return path.join(this.dir, `${crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`)
  }
  /** where held files wait (by their sha256) */
  heldDir(key: string): string {
    return path.join(this.dir, 'held', crypto.createHash('sha256').update(key).digest('hex').slice(0, 32))
  }
  /** where received files that could not be written wait (by their sha256) */
  againDir(key: string): string {
    return path.join(this.dir, 'again', crypto.createHash('sha256').update(key).digest('hex').slice(0, 32))
  }
  /** the app's own trash, when the system trash does not work */
  get fallbackTrash(): string {
    return path.join(this.dir, 'trash')
  }

  read(key: string, root: string): SyncState {
    try {
      const v = JSON.parse(fs.readFileSync(this.file(key), 'utf8')) as SyncState
      if (v && v.v === 1 && v.root === root && v.files && typeof v.files === 'object') return { ...emptyState(root), ...v }
    } catch {}
    return emptyState(root)
  }

  write(key: string, s: SyncState) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const f = this.file(key)
    const tmp = `${f}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 })
    fs.renameSync(tmp, f)
  }

  forget(key: string) {
    fs.rmSync(this.file(key), { force: true })
    fs.rmSync(this.heldDir(key), { recursive: true, force: true })
    fs.rmSync(this.againDir(key), { recursive: true, force: true })
  }

  /** keep a received file that could not be written (by hash) */
  keepAgain(key: string, sha256: string, bytes: Uint8Array) {
    const d = this.againDir(key)
    fs.mkdirSync(d, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(d, sha256), bytes, { mode: 0o600 })
  }
  again(key: string, sha256: string): Buffer | null {
    try {
      const b = fs.readFileSync(path.join(this.againDir(key), sha256))
      return crypto.createHash('sha256').update(b).digest('hex') === sha256 ? b : null
    } catch {
      return null
    }
  }
  dropAgain(key: string, sha256?: string) {
    fs.rmSync(sha256 ? path.join(this.againDir(key), sha256) : this.againDir(key), { recursive: true, force: true })
  }

  /** keep a held file's bytes (by hash) */
  hold(key: string, sha256: string, bytes: Uint8Array) {
    const d = this.heldDir(key)
    fs.mkdirSync(d, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(d, sha256), bytes, { mode: 0o600 })
  }
  held(key: string, sha256: string): Buffer | null {
    try {
      const b = fs.readFileSync(path.join(this.heldDir(key), sha256))
      return crypto.createHash('sha256').update(b).digest('hex') === sha256 ? b : null
    } catch {
      return null
    }
  }
  dropHeld(key: string) {
    fs.rmSync(this.heldDir(key), { recursive: true, force: true })
  }
}
