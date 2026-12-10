// The folder sync on the computer (docs/decisions/20261202-folder-sync.md, "Desktop app"; plan
// docs/AGENTS/plan/20261202-0756-terminal-project-git.md on plan/terminal-project-git, PR 2). One FolderSync per
// person, team, project and folder on this computer. It runs no git: it keeps a manifest of what it last synced, sends
// the files that changed with that point as their base, and receives the team's changes (server/src/sync/service.ts
// through server/src/routes/sync.ts, with the team page's session).
//
// It runs only at the moments the terminal gives it (main/terminal.ts): the start of a turn, before a terminal_run,
// after the run returns, and when that tab is back at its prompt. Never on a timer, so a left-open app never keeps a
// sleeping team server awake. One sync at a time per folder.
//
// Safety (review 2 of the plan):
// - C1, received code: any received byte change to a non-media file that this computer did not send itself sets the
//   folder's flag, whoever wrote it. Media by magic bytes (shared/src/manifest/media.ts); a file with the exec bit is
//   code, never media. The flag is kept per folder by real path for every chat (flags.ts), on disk before the received
//   files. main/terminal.ts clears it only after a click on a run a rule would have let through, started in the folder;
//   never while held files exist; it is set again when held files are written. A restore on the team sets it too.
// - C2, hold: while a process runs in a terminal tab in or around the folder (or a run waits to be typed there),
//   received code and received deletes are kept in the app's folder, not written; media are written at once.
// - H3, safe writes (sync/write.ts) and the safe read (sync/read.ts).
// - A local edit not sent yet is never written over: the received file goes beside it as a copy. A received delete of
//   a locally changed file keeps the local file as a copy. Deletes go to the trash, never a hard delete.
// - A received file that cannot be written (locked, read only, no permission, a full disk) waits in state.again and is
//   written at the next receive; meanwhile its path is never sent (its bytes here are older than the team's). Edited
//   here meanwhile: the local version moves to a copy and the team's file is written (never sent back over it).
// - Names: the team keeps paths in NFC. Every path given to the team (zip entries, deletes, bases, uploads) is NFC, and
//   every path the team answers or lists is the file's real name here when one has the same NFC (a decomposed Hangul
//   name from a macOS zip): files are read and written under their real names, and such a file is sent once, not at
//   every run (Linux QA F2). Two names here that are one on a Mac or Windows (a case-sensitive disk): one is sent, the
//   others are listed (read.ts leaveOutFoldClashes; the team names such paths too: params.clash 'case', Linux QA F1).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { SYNC_ENTRIES_MAX, SYNC_ENTRY_MAX, SYNC_MEDIA_REPO_MAX, type SyncChangesList, type SyncSent } from '@mycel/shared/api/sync'
import { UPLOAD_CHUNK_SIZE } from '@mycel/shared/api/common'
import { foldCollisions, judgePath, pathKey } from '@mycel/shared/manifest/exclude'
import { newNameProblem } from '@mycel/shared/manifest/names'
import { sameStat } from '@mycel/shared/manifest/walk'
import { mediaKind } from '@mycel/shared/manifest/media'
import { AttributesUnread, hashOneLink, leaveOutFoldClashes, PlaceholderCheck, readChunk, readOneLink, realFolderOf, scanFolder, statOf, winAttributes, type AttributesOf, type LocalFile, type LocalScan } from './read'
import { safeRename, safeTrash, safeWrite, UnsafePath, type TrashFn } from './write'
import { SyncStore, type FileMark, type SyncState } from './state'
import { BadReceive, readZipFile, storedZip, storedZipSize, type ZipIn } from './zip'

/** The team server through the team page's own session (main/app-window.ts teamIo). */
export interface SyncHttp {
  /** JSON; a POST, PUT or DELETE carries the CSRF header */
  json(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<{ status: number; body: any }>
  /** GET into a new file (mode 0600), at most `max` bytes; the status */
  download(path: string, file: string, max: number): Promise<number>
  /** multipart POST: text fields and one file part named "file" */
  form(path: string, fields: Record<string, string>, file: Uint8Array): Promise<{ status: number; body: any }>
  /** PUT bytes (an upload chunk) */
  put(path: string, bytes: Uint8Array): Promise<{ status: number; body: any }>
}

/** A question the sync puts on the pane's bar (main/terminal.ts): yes, no, or no answer (no answer in time, stopped). */
export type SyncAsk =
  | { kind: 'sync-first'; count: number; bytes: number; folder: string }
  | { kind: 'sync-both'; folder: string; name: string }
  | { kind: 'sync-deletes'; count: number; folder: string }
/** yes: Send / Combine / Delete; team: "Use the team's files" (sync-both only); no: Not now / Keep them on the team;
 * none: no answer in time, stopped */
export type SyncAnswer = 'yes' | 'team' | 'no' | 'none'

/** Why the folder is not kept in step (the pane's line). */
export type SyncOff = 'busy' | 'bad_path' | 'read_only' | 'old_server' | 'git_missing' | 'github_mode' | 'repo_gone' | 'left_out' | 'no_project' | 'guest' | 'no_access' | 'bad_subfolder' | 'repo_full' | 'storage_full' | 'too_many_roots' | 'nested_root' | 'too_many_files' | 'not_now' | 'not_linked' | 'refused' | 'missing' | 'cloud_check' | 'too_large' | 'other'

export interface SyncReport {
  /** synced; off (see `off`); offline (the server could not be reached); combine (text conflicts wait for the AI) */
  outcome: 'synced' | 'off' | 'offline' | 'combine'
  off?: SyncOff
  /** the team server's own plain sentence for the refusal, in the person's language (a person removed from the chat or
   * project: "You're no longer a member of …"); shown instead of the pane's own line when there is one */
  message?: string
  /** files written or moved to the trash on this computer */
  received: number
  /** files sent */
  sent: number
  /** text conflicts the AI combines first (the team's chat:sync/ place) */
  combine: string[]
  /** paths not written or not sent (a link on the way, a refused name, a type the team does not keep) */
  problems: string[]
  /** names that cannot be used on some computer (Windows: < > : " | ? *, a trailing dot or space, CON, NUL, …) or that
   * the team refused: left out, listed, the rest syncs */
  badNames: string[]
  /** files whose name differs from another file's here only in capital letters (or in how an accent is stored): Mac and
   * Windows cannot hold both, so one is shared and these are left out, listed (a case-sensitive disk only) */
  caseClash: string[]
  /** received code waiting (a process runs in the folder) */
  held: number
  /** local changes not sent yet (still changing, read only, a delete kept) */
  unsent: number
  /** received deletes moved to the trash */
  trashed: number
  /** deletes the team did not take (the team file changed since this computer had it): it comes back with the receive */
  notDeleted: number
  /** files here the team no longer has after its history started again: kept on this computer, never sent as new */
  localOnly: number
  /** online-only files of a cloud app (OneDrive, Dropbox on Windows): never read or written, listed */
  onlineOnly: string[]
  /** subfolders that got their own access after this computer had their files: the copies here stay, not synced */
  limitedHere: string[]
  /** the team cannot record changes now (the folder's files are over the cap, or the team's storage is full): sends are
   * refused until then (SyncChangesList.full) */
  full?: 'repo_full' | 'storage_full'
}

export interface FolderSyncOptions {
  /** team/person/project: the state's key */
  key: string
  /** the folder's real path */
  root: string
  store: SyncStore
  http: SyncHttp
  trash: TrashFn
  /** does a terminal tab run a process in this folder now (fail closed: true when unknown) */
  running: () => Promise<boolean>
  /** a folder for downloads (the app's own) */
  tmpDir: string
  /** the localized words of copies and the moved folder */
  words: { teamCopy: string; yourCopy: string; beforeLinking: (name: string) => string }
  /** two looks at a changed file this far apart: it is sent only when size and mtime are equal (default 2 s) */
  stableMs?: number
  sleep?: (ms: number) => Promise<void>
  platform?: NodeJS.Platform
  now?: () => Date
  /** test seams: the files one sync reads (default SNAPSHOT_MAX_FILES), and the online-only check (read.ts onlineOnly) */
  maxFiles?: number
  online?: (st: fs.Stats) => boolean
  /** test seam: the Windows attributes of files that may be online-only (default read.ts winAttributes) */
  attributes?: AttributesOf
}

/** A file larger than this, or media larger than SYNC_MEDIA_REPO_MAX, goes as an upload, not in the zip. */
const ZIP_PART_MAX = 40 * 1024 * 1024
const ZIP_PART_ENTRIES = Math.min(4000, SYNC_ENTRIES_MAX)
/** the most bytes of one send's `meta` field: the server takes 64 KB of multipart text in all (http/multipart.ts
 * MULTIPART_OVERHEAD_MAX), so this leaves room for the part headers and the estimate's slack */
const META_PART_MAX = 40 * 1024
/** meta without any path (chatId, turnId, base, keys) */
const META_BASE = 400
const jsonBytes = (s: string) => Buffer.byteLength(JSON.stringify(s))
/** a `bases` entry: {"path":…,"baseSha256":"<64 hex>"}, */
const baseCost = (p: string) => jsonBytes(p) + 100
/** a delete: in `deletes` and in `bases` */
const deleteCost = (p: string) => 2 * jsonBytes(p) + 102
/** an upload: {"path":…,"uploadId":…,"baseSha256":"<64 hex>"}, */
const mediaCost = (p: string) => jsonBytes(p) + 200
/** One send of a sync: zip entries, uploads and deletes. */
interface SendPart<F> { files: F[]; big: F[]; dels: string[]; cost: number }
const newPart = <F>(): SendPart<F> => ({ files: [], big: [], dels: [], cost: META_BASE })
/** a large delete asks first: more than this many files, or more than this share of the folder */
const DELETES_ASK_COUNT = 50
const DELETES_ASK_SHARE = 0.2
/** names Windows cannot write, and its path length */
const WINDOWS_BAD = /[<>:"|?*]/
const WINDOWS_MAX_PATH = 260
/** picture names (for the frames folders: more than 200 pictures in one folder go as uploads) */
const PICTURE_EXT = /\.(png|apng|jpe?g|jfif|gif|webp|bmp|tiff?|ico|heic|heif|avif)$/i
const FRAMES_MAX = 200

const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
/** the team's form of a path (the team keeps NFC names) */
const nfc = (p: string) => p.normalize('NFC')
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const markOf = (st: { size: number; mtimeMs: number; ctimeMs: number; ino: number }, sha: string): FileMark => ({ size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ino: st.ino, sha256: sha })

/** The fixed word of a refusal (HttpError params.reason: `{ error: { params: { reason } } }`). */
const reasonOf = (body: any): string | undefined => {
  const r = body?.error?.params?.reason ?? body?.params?.reason
  return typeof r === 'string' ? r : undefined
}

/** Is this a status where a waking or busy server may answer later (retry)? */
const retryable = (s: number) => s === 0 || s === 502 || s === 503 || s === 504

const uniq = (xs: string[]): string[] => [...new Set(xs)]
const emptyReport = (): SyncReport => ({ outcome: 'synced', received: 0, sent: 0, combine: [], problems: [], badNames: [], caseClash: [], held: 0, unsent: 0, trashed: 0, notDeleted: 0, localOnly: 0, onlineOnly: [], limitedHere: [] })
/** `p` is `folder` or inside it (compared in NFC: `folder` may be the team's name of a folder here) */
const under = (p: string, folder: string) => { const a = nfc(p), b = nfc(folder); return a === b || a.startsWith(`${b}/`) }
/** A read failed because the system refused it (another program holds the file locked: EBUSY, EPERM, EACCES on
 * Windows; no permission), not because the file went away or changed while read. */
const heldOrDenied = (e: unknown) => { const c = (e as NodeJS.ErrnoException)?.code; return typeof c === 'string' && c !== 'ENOENT' && c !== 'ENOTDIR' }
/** Did the team refuse the named paths as other spellings of a name (two names that are one on a Mac or Windows)? */
const clashRefusal = (body: any) => (body?.error?.params ?? body?.params)?.clash === 'case'
/** The paths a send's bad_path refusal names (names the team files cannot take): params.paths (a JSON list), else
 * params.path; none: an older server, or a refusal of the send as a whole. */
const refusedPathsOf = (body: any): string[] => {
  const params = body?.error?.params ?? body?.params
  try {
    const list = typeof params?.paths === 'string' ? JSON.parse(params.paths) : null
    if (Array.isArray(list)) return list.filter((p): p is string => typeof p === 'string')
  } catch {}
  return typeof params?.path === 'string' ? [params.path] : []
}

class Offline extends Error { constructor() { super('offline'); this.name = 'Offline' } }
class Off extends Error { constructor(readonly why: SyncOff, readonly said?: string) { super(why); this.name = 'Off' } }
/** the team refused a path of the send as inside a folder with its own access (made since this computer's last look) */
class Limited extends Error { constructor() { super('limited'); this.name = 'Limited' } }

export class FolderSync {
  private chain: Promise<unknown> = Promise.resolve()
  private state: SyncState
  /** paths whose text conflict waits for the AI's combine (1b): not written by the receive right after the send */
  private waiting = new Set<string>()
  /** files that may be online-only: decided by their attributes (read.ts) */
  private placeholders: PlaceholderCheck

  constructor(private o: FolderSyncOptions) {
    this.state = o.store.read(o.key, o.root)
    this.placeholders = new PlaceholderCheck(o.root, o.attributes ?? ((abs) => winAttributes(abs, o.tmpDir)), o.platform ?? process.platform)
  }

  get root(): string { return this.o.root }
  get linked(): boolean { return !!this.state.syncId && this.state.linked }
  get teamFolder(): string { return this.state.folder }
  get canSend(): boolean { return this.state.canSend }
  get lastSync(): number | null { return this.state.lastSync }
  get heldCount(): number { return this.state.held.length + this.state.heldDeletes.length }
  get media(): SyncState['media'] { return this.state.media }
  get leftOut(): string[] { return this.state.leftOut }
  /** files that wait for the AI's combine, as the last sync learnt them */
  get combineWaiting(): string[] { return this.state.combine }

  /** The received-code flag of this folder (null: none; flags.ts, by real path). */
  flag(): { files: string[] } | null {
    const f = this.o.store.flags.get(this.o.root)
    return f ? { files: f.files } : null
  }

  /** Clear this folder's flag (main/terminal.ts decides when: a click on a run a rule would have allowed, in this
   * folder). Never while received code or deletes are held: they would be written later with no question. */
  answered() {
    this.o.store.flags.clear(this.o.root)
  }

  /** received code or deletes kept for later */
  private get holding(): boolean { return this.state.held.length > 0 || this.state.heldDeletes.length > 0 }

  private save() {
    this.o.store.write(this.o.key, this.state)
    // the flag store knows whether this state holds files for the folder (the flag never clears meanwhile)
    this.o.store.flags.setHeld(this.o.root, this.o.key, this.holding)
  }

  /** on disk when this returns (before any received file is written) */
  private setFlag(files: string[]) {
    this.o.store.flags.set(this.o.root, files, this.o.now?.() ?? new Date())
  }

  /** One sync at a time per folder. */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn)
    this.chain = run.catch(() => {})
    return run
  }

  /**
   * Keep the folder in step: link (first time), write held files when nothing runs, send the local changes, receive the
   * team's. `ask`: questions on the bar (absent: no question is put, so a first link or a large delete waits for the
   * next run). `sendOnly`: after a run (no receive). `retryMs`: how long a waking server is waited for.
   */
  sync(o: { chatId: string; turnId?: string; ask?: (a: SyncAsk) => Promise<SyncAnswer>; sendOnly?: boolean; retryMs?: number }): Promise<SyncReport> {
    return this.locked(() => this.run(o))
  }

  private async run(o: { chatId: string; turnId?: string; ask?: (a: SyncAsk) => Promise<SyncAnswer>; sendOnly?: boolean; retryMs?: number }): Promise<SyncReport> {
    const r = emptyReport()
    const until = Date.now() + (o.retryMs ?? 0)
    try {
      // the folder is gone or is now a link (moved, unplugged drive): never synced, so a missing folder is never sent
      // as every file deleted
      if (realFolderOf(this.o.root) !== this.o.root) throw new Off('missing')
      this.recover()
      if (!this.state.syncId) await this.link(o.chatId, until)
      if (!this.state.linked) {
        if (!o.ask) throw new Off('not_linked')
        await this.firstLink(o.chatId, o.ask, until)
      }
      if (!o.sendOnly) await this.releaseHeld(r)
      let sent: 'ok' | 'combine'
      try { sent = await this.send(o, until, r) } catch (e) {
        if (!(e instanceof Limited)) throw e
        // a subfolder got its own access: learn the folders left out again (the link answers them), then send once more
        await this.link(o.chatId, until)
        // still refused: some folders here have their own access now (the server names none): a plain line, not 'other'
        try { sent = await this.send(o, until, r) } catch (e2) { if (e2 instanceof Limited) throw new Off('left_out'); throw e2 }
      }
      // the files that wait in this chat for the AI's combine, as the team names them at the last receive (absent: an
      // older server, which only the send that made a conflict tells)
      let waiting: string[] | undefined
      if (sent === 'combine') {
        // the team moved on since this computer's point: receive first, then send again once
        waiting = await this.receive(o.chatId, until, r)
        const again = await this.send(o, until, r)
        // the team changed the folder again meanwhile: the next moment tries again
        if (again === 'combine') throw new Off('busy')
      }
      if (!o.sendOnly) waiting = await this.receive(o.chatId, until, r)
      // every sync reports what still waits, not only the one whose send made the conflict: the turn-start sync makes it
      // and the run's own sync right after sends nothing new (Linux app QA item 6); a send-only sync keeps what it knew
      this.state.combine = uniq(waiting ? [...waiting, ...r.combine] : o.sendOnly ? [...this.state.combine, ...r.combine] : r.combine)
      r.combine = [...this.state.combine]
      if (r.combine.length) r.outcome = 'combine'
      this.state.lastSync = (this.o.now?.() ?? new Date()).getTime()
    } catch (e) {
      if (e instanceof Offline) r.outcome = 'offline'
      else if (e instanceof Off) { r.outcome = 'off'; r.off = e.why; if (e.said) r.message = e.said }
      else { r.outcome = 'off'; r.off = 'other'; r.problems.push(String((e as Error)?.message ?? e).slice(0, 200)) }
      // a conflict this sync made still waits
      if (r.combine.length) this.state.combine = uniq([...this.state.combine, ...r.combine])
    }
    return this.finish(r)
  }

  private finish(r: SyncReport): SyncReport {
    this.waiting.clear()
    r.held = this.heldCount
    r.localOnly = this.state.localOnly.length
    this.save()
    return r
  }

  // ---------------------------------------------------------------- the server

  private async call<T extends { status: number; body: any }>(until: number, fn: () => Promise<T>): Promise<T> {
    let wait = 1000
    for (;;) {
      let res: T
      try { res = await fn() } catch { res = { status: 0, body: null } as T }
      if (!retryable(res.status) || reasonOf(res.body) || Date.now() + wait > until) {
        // a server without git says so in its refusal, not as a waking server
        if (reasonOf(res.body) === 'git_missing') throw new Off('git_missing')
        if (res.status === 0 || retryable(res.status)) throw new Offline()
        return res
      }
      await (this.o.sleep ?? ((ms) => new Promise((ok) => setTimeout(ok, ms))))(wait)
      wait = Math.min(wait * 2, 8000)
    }
  }

  /** a refusal of the server as the reason the pane shows */
  private refusal(res: { status: number; body: any }): never {
    const reason = reasonOf(res.body)
    if (res.status === 429) throw new Offline()
    const known: SyncOff[] = ['github_mode', 'repo_gone', 'git_missing', 'no_project', 'guest', 'no_access', 'bad_subfolder', 'repo_full', 'storage_full', 'too_many_roots', 'nested_root', 'too_many_files']
    // the team's own sentence (in the person's language), kept to show as it is
    const m = res.body?.error?.message
    const said = typeof m === 'string' && m.trim() ? m.trim().slice(0, 300) : undefined
    // removed from the chat (its people changed: no_longer_shared) or the project, or never in the chat (not_in_chat):
    // no access any more, with the server's plain sentence (never "tries again")
    if (reason === 'no_longer_member' || reason === 'not_member' || reason === 'no_longer_shared' || reason === 'not_in_chat') throw new Off('no_access', said)
    if (known.includes(reason as SyncOff)) throw new Off(reason as SyncOff)
    // a send bigger than the team server takes in one request (an older app, or a server with a smaller limit)
    if (res.status === 413) throw new Off('too_large')
    // a name the team folder cannot keep (a character or name another computer cannot use, two names that are one on a
    // Mac or Windows): the pane's own sentence (the server's words here are for developers)
    if (reason === 'bad_path') throw new Off('bad_path')
    // the person may read the folder but not change it any more: their changes stay here
    if (reason === 'read_only') throw new Off('read_only')
    // a refusal of the team folder itself with plain words of its own (a look-alike name, a name it cannot take: its
    // fields say which), or any other reason with the server's sentence: shown as it is
    if (said && (reason || res.body?.error?.fields)) throw new Off('other', said)
    // the team changed the folder at the same moment (a 409 with nothing more): the next run tries again
    if (res.status === 409) throw new Off('busy')
    throw new Off('other')
  }

  private async link(chatId: string, until: number) {
    const res = await this.call(until, () => this.o.http.json('POST', '/api/sync/link', { chatId }))
    // a server before folder sync: the plain folder, as before
    if (res.status === 404 && !reasonOf(res.body)) throw new Off('old_server')
    if (res.status !== 200) this.refusal(res)
    const b = res.body as { syncId: string; folder: string; canSend: boolean; leftOut: string[] }
    if (this.state.syncId !== b.syncId) {
      // another synced folder (a new link after an unlink): this computer starts again
      const root = this.state.root
      this.state = { ...this.state, ...{ syncId: b.syncId, head: null, linked: false, files: {}, sent: {}, receiving: [], again: [], localOnly: [], refusedNames: {}, clashNames: [], root } }
      this.o.store.dropAgain(this.o.key)
    }
    this.state.folder = b.folder
    this.state.canSend = b.canSend
    this.state.leftOut = b.leftOut ?? []
    this.save()
  }

  // ---------------------------------------------------------------- first link

  private async firstLink(chatId: string, ask: (a: SyncAsk) => Promise<SyncAnswer>, until: number) {
    const scan = await this.scan()
    let bytes = 0
    for (const f of scan.files.values()) bytes += f.size
    const local = scan.files.size
    // what the team has: one receive of the list only would cost as much as the receive itself, so it is the receive
    const list = await this.fetchChanges(chatId, null, until)
    try {
      const team = list.list.files.length + list.list.media.length
      if (!local || !this.state.canSend) {
        // nothing here, or read only (nothing goes out; a local file is never written over): the team's files come (received code: the flag is set by the receive)
        this.state.linked = true
        this.save()
        return
      }
      if (!team) {
        const a = await ask({ kind: 'sync-first', count: local, bytes, folder: this.state.folder })
        if (a !== 'yes') throw new Off('not_now')
        this.state.linked = true
        this.save()
        return
      }
      // never while something runs in or around the folder: either choice changes its files under that program
      if (await this.o.running()) throw new Off('not_linked')
      const name = path.basename(this.o.root)
      const a = await ask({ kind: 'sync-both', folder: this.state.folder, name })
      if (a !== 'yes' && a !== 'team') throw new Off('not_now')
      if (a === 'team') {
        // "Use the team's files": this computer's files move to "<name> (before linking)" next to the folder
        this.moveAside(name)
      } else {
        // "Combine": where both have a file, this computer's version is sent as a new version (the team's stays in the
        // file's version history); files only one side has go to the other
        const here = new Map([...scan.files.keys()].map((p) => [nfc(p), p] as const))
        for (const f of list.list.files) this.state.files[here.get(nfc(f.path)) ?? f.path] ??= { size: -1, mtimeMs: 0, ctimeMs: 0, ino: 0, sha256: f.sha256 }
      }
      // both choices: the folder now holds bytes this computer did not send (plan decision 12)
      this.setFlag(['*'])
      this.state.linked = true
      this.save()
    } finally {
      fs.rmSync(list.file, { force: true })
    }
  }

  /** Move every entry of the folder into a new folder next to it (same drive: a rename each). */
  private moveAside(name: string) {
    const parent = path.dirname(this.o.root)
    let dest = ''
    for (let n = 1; n < 100; n++) {
      const cand = path.join(parent, n === 1 ? this.o.words.beforeLinking(name) : `${this.o.words.beforeLinking(name)} ${n}`)
      try { fs.mkdirSync(cand, { mode: 0o755 }); dest = cand; break } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
    }
    if (!dest) throw new Off('other')
    for (const e of fs.readdirSync(this.o.root)) fs.renameSync(path.join(this.o.root, e), path.join(dest, e))
    this.state.files = {}
    this.state.localOnly = []
    this.state.again = []
    this.o.store.dropAgain(this.o.key)
  }

  // ---------------------------------------------------------------- local changes

  /** The walk of the folder. More files than one sync reads: nothing is sent or received (a part of the folder would
   * look deleted, and a local edit the walk did not reach could be written over). */
  private async scan(): Promise<LocalScan> {
    const s = scanFolder(this.o.root, { ...(this.o.maxFiles !== undefined ? { maxFiles: this.o.maxFiles } : {}), ...(this.o.online ? { online: this.o.online } : {}), platform: this.o.platform ?? process.platform })
    if (s.truncated) throw new Off('too_many_files')
    // the attributes that tell a cloud placeholder from a small file could not be read: this run stops here, before it
    // reads, skips or records anything on a guess (a skipped received update with the head moved on would be lost)
    try { return await this.placeholders.resolve(s) } catch (e) { if (e instanceof AttributesUnread) throw new Off('cloud_check'); throw e }
  }

  /** the subfolders left out (their own access) that still have files here */
  private limitedHere(scan: LocalScan): string[] {
    const keys = [...scan.files.keys()]
    return this.state.leftOut.filter((l) => keys.some((p) => under(p, l)))
  }

  /** After a crash during a receive: a listed file whose hash is the journal's is received, not a local edit. */
  private recover() {
    if (!this.state.receiving.length) return
    for (const j of this.state.receiving) {
      const abs = path.join(this.o.root, ...j.path.split('/'))
      try {
        const st = fs.lstatSync(abs)
        if (!st.isFile()) continue
        const h = hashOneLink(abs, st)
        if (h.sha256 === j.sha256) this.state.files[j.path] = markOf(st, h.sha256)
      } catch {}
    }
    this.state.receiving = []
    this.save()
  }

  /** The local changes against the manifest: changed files (hashed), deleted paths, and changed files that could not be
   * read now (locked by another program, no permission: sent at a later run). */
  private async changes(): Promise<{ changed: { path: string; st: LocalFile; sha256: string; head: Buffer }[]; deleted: string[]; unreadable: string[]; scan: LocalScan; foldOut: string[] }> {
    const scan = await this.scan()
    // two names here that are one on a Mac or Windows: the one the team knows (else the first) is sent, the others are
    // left out and listed, never taken as deleted
    const fold = leaveOutFoldClashes(scan.files, Object.keys(this.state.files))
    const changed: { path: string; st: LocalFile; sha256: string; head: Buffer }[] = []
    const unreadable: string[] = []
    // files the team no longer has after its history started again: never sent back as new
    const localOnly = new Set(this.state.localOnly)
    // received files not written yet: their bytes here are older than the team's, never sent (nor their delete)
    const again = new Set(this.state.again.map((a) => a.path))
    // a subfolder that got its own access: the copies here stay, never sent (the team refuses them)
    const leftOut = this.state.leftOut
    for (const [p, st] of fold.files) {
      if (localOnly.has(p) || again.has(p) || leftOut.some((l) => under(p, l))) continue
      const m = this.state.files[p]
      if (m && sameStat(m as never, st)) continue
      let h
      // gone since the walk: nothing to say (the next walk sees the delete); locked or not readable: unsent and listed
      try { h = hashOneLink(path.join(this.o.root, ...p.split('/')), st) } catch (e) { if (heldOrDenied(e)) unreadable.push(p); continue }
      if (m && m.sha256 === h.sha256) { this.state.files[p] = markOf(st, h.sha256); continue }
      // a name the team refused, not changed since: not sent again (listed)
      if (this.state.refusedNames[p] === h.sha256) continue
      changed.push({ path: p, st, sha256: h.sha256, head: h.head })
    }
    for (const p of Object.keys(this.state.refusedNames)) if (!scan.files.has(p)) delete this.state.refusedNames[p]
    this.state.clashNames = (this.state.clashNames ?? []).filter((p) => p in this.state.refusedNames)
    const gone = new Set([...scan.links, ...scan.refused, ...scan.online, ...again])
    const deleted = Object.keys(this.state.files).filter((p) => !scan.files.has(p) && !gone.has(p) && !leftOut.some((l) => under(p, l)) && this.state.files[p]!.size >= 0)
    return { changed, deleted, unreadable, scan, foldOut: fold.out }
  }

  /** Only files whose size and mtime stay the same over two looks (a render may still write them). */
  private async stable<T extends { path: string; st: LocalFile }>(list: T[]): Promise<{ ok: T[]; moving: number }> {
    if (!list.length) return { ok: [], moving: 0 }
    await (this.o.sleep ?? ((ms) => new Promise((ok) => setTimeout(ok, ms))))(this.o.stableMs ?? 2000)
    const ok: T[] = []
    for (const f of list) {
      try {
        const st = fs.lstatSync(path.join(this.o.root, ...f.path.split('/')))
        if (st.isFile() && st.size === f.st.size && st.mtimeMs === f.st.mtimeMs && st.ino === f.st.ino) ok.push(f)
      } catch {}
    }
    return { ok, moving: list.length - ok.length }
  }

  // ---------------------------------------------------------------- send

  private async send(o: { chatId: string; turnId?: string; ask?: (a: SyncAsk) => Promise<SyncAnswer> }, until: number, r: SyncReport): Promise<'ok' | 'combine'> {
    const { changed, deleted, unreadable, scan, foldOut } = await this.changes()
    r.onlineOnly = scan.online
    r.limitedHere = this.limitedHere(scan)
    // names no computer may have (and names the team refused before): left out, listed; the rest is sent
    const clashed = new Set(this.state.clashNames)
    r.badNames = [...new Set([...r.badNames, ...scan.refused, ...Object.keys(this.state.refusedNames).filter((p) => !clashed.has(p))])]
    r.caseClash = [...new Set([...r.caseClash, ...foldOut, ...clashed])]
    // a changed file another program holds locked: sent at a later run, said now (as a receive into a locked file is);
    // counted once when the send runs twice in one sync
    const newlyLocked = unreadable.filter((p) => !r.problems.includes(p))
    r.unsent += newlyLocked.length
    r.problems.push(...newlyLocked)
    if (!this.state.canSend) { r.unsent += changed.length + deleted.length; return 'ok' }
    let deletes = deleted
    const total = Object.keys(this.state.files).length
    if (deletes.length && (deletes.length > DELETES_ASK_COUNT || deletes.length > total * DELETES_ASK_SHARE)) {
      const a = o.ask ? await o.ask({ kind: 'sync-deletes', count: deletes.length, folder: this.state.folder }) : 'none'
      if (a === 'no') {
        // "Keep them on the team": not asked again; they come back only when the team changes them
        for (const p of deletes) delete this.state.files[p]
        deletes = []
      } else if (a !== 'yes') { r.unsent += deletes.length; deletes = [] }
    }
    // a path whose text conflict waits for the combine is not sent again
    const { ok, moving } = await this.stable(changed)
    r.unsent += moving
    if (!ok.length && !deletes.length) return 'ok'
    // which go as uploads: large files, media over 1 MB, the pictures of a frames folder
    const pictures = new Map<string, number>()
    for (const p of Object.keys(this.state.files).concat(ok.map((f) => f.path))) if (PICTURE_EXT.test(p)) pictures.set(dirOf(p), (pictures.get(dirOf(p)) ?? 0) + 1)
    const upload = (f: { path: string; st: LocalFile; head: Buffer }) => {
      // a file with the exec bit is code, never media (it goes in the zip with its bit)
      const kind = this.execOf(f.path) ? null : mediaKind(f.path, f.head)
      return f.st.size > SYNC_ENTRY_MAX || (!!kind && f.st.size > SYNC_MEDIA_REPO_MAX) || (kind === 'picture' && (pictures.get(dirOf(f.path)) ?? 0) > FRAMES_MAX)
    }
    const big = ok.filter(upload)
    const small = ok.filter((f) => !upload(f))
    // parts of at most ZIP_PART_MAX and ZIP_PART_ENTRIES, and a `meta` field of at most META_PART_MAX (the server takes
    // 64 KB of text fields in all: a first send of 2000 small files was refused with 413, Windows QA F1); the uploads and
    // the deletes follow the last files (a move, a delete and a new file with the same bytes, stays in one send while
    // they fit), then parts of their own
    const parts: SendPart<(typeof small)[number]>[] = [newPart()]
    const fits = (cur: SendPart<unknown>, cost: number) => cur.cost + cost <= META_PART_MAX
    const nonEmpty = (cur: SendPart<unknown>) => cur.files.length + cur.big.length + cur.dels.length > 0
    for (const f of small) {
      const cur = parts.at(-1)!
      const cost = baseCost(f.path)
      if (cur.files.length && (storedZipSize([...cur.files, f].map((x) => ({ name: x.path, size: x.st.size }))) > ZIP_PART_MAX || cur.files.length >= ZIP_PART_ENTRIES || !fits(cur, cost))) parts.push({ ...newPart(), files: [f], cost: META_BASE + cost })
      else { cur.files.push(f); cur.cost += cost }
    }
    for (const f of big) {
      const cost = mediaCost(f.path)
      if (nonEmpty(parts.at(-1)!) && !fits(parts.at(-1)!, cost)) parts.push(newPart())
      const cur = parts.at(-1)!
      cur.big.push(f); cur.cost += cost
    }
    for (const p of deletes) {
      const cost = deleteCost(p)
      if (nonEmpty(parts.at(-1)!) && !fits(parts.at(-1)!, cost)) parts.push(newPart())
      const cur = parts.at(-1)!
      cur.dels.push(p); cur.cost += cost
    }
    // a send in more than one part: every part carries one id. The server keeps it on a person's first send only, so the
    // folder's history shows those parts as one first send with the total count (server/src/sync/history.ts); an older
    // server ignores the field
    const sendId = parts.length > 1 ? crypto.randomUUID() : null
    for (const part of parts) {
      const entries: (ZipIn & { st: LocalFile; sha256: string })[] = []
      for (const f of part.files) {
        let data: Buffer
        try { data = readOneLink(path.join(this.o.root, ...f.path.split('/')), SYNC_ENTRY_MAX, f.st) } catch (e) { r.unsent++; if (heldOrDenied(e)) r.problems.push(f.path); continue }
        if (sha256(data) !== f.sha256) { r.unsent++; continue }
        entries.push({ name: f.path, data, exec: this.execOf(f.path), st: f.st, sha256: f.sha256 })
      }
      const media: { path: string; uploadId: string; baseSha256: string | null; st: LocalFile; sha256: string }[] = []
      for (const f of part.big) {
        const id = await this.upload(f, until).catch((e) => { if (e instanceof Offline) throw e; return null })
        if (id) media.push({ path: f.path, uploadId: id, baseSha256: this.baseSha(f.path), st: f.st, sha256: f.sha256 })
        else { r.unsent++; r.problems.push(f.path) }
      }
      let dels = part.dels
      let res: { status: number; body: any } = { status: 0, body: null }
      // the team answers with NFC names: each is the real name here it stands for
      const here = new Map<string, string>([...part.files.map((f) => f.path), ...part.big.map((f) => f.path), ...part.dels].map((p) => [nfc(p), p] as const))
      const local = (p: string) => here.get(nfc(p)) ?? p
      // paths the team refuses by name (it names them all at once): left out, listed and remembered (saved), and the rest
      // goes again once; a second refusal ends as before
      for (let tries = 0; ; tries++) {
        if (!entries.length && !media.length && !dels.length) break
        // the team file each zip entry and delete is based on: the server needs it for the paths its history does not
        // keep (large media, frames, large files); it ignores it for the others
        // every path in the team's form (NFC), the zip's names too
        const bases = [...entries.map((e) => e.name), ...dels].map((p) => ({ path: nfc(p), baseSha256: this.baseSha(p) }))
        const meta = { chatId: o.chatId, ...(o.turnId ? { turnId: o.turnId } : {}), base: this.state.head, deletes: dels.map(nfc), media: media.map((m) => ({ path: nfc(m.path), uploadId: m.uploadId, baseSha256: m.baseSha256 })), bases }
        const zip = entries.length ? storedZip(entries.map((e) => ({ ...e, name: nfc(e.name) }))) : new Uint8Array(0)
        res = await this.call(until, () => this.o.http.form(`/api/sync/${this.state.syncId}/send`, { meta: JSON.stringify(meta), ...(sendId ? { sendId } : {}) }, zip))
        if (res.status === 200) break
        const named = new Set(reasonOf(res.body) === 'bad_path' ? refusedPathsOf(res.body).map(local) : [])
        const inSend = [...entries.map((e) => e.name), ...media.map((m) => m.path), ...dels].filter((p) => named.has(p))
        if (tries === 0 && inSend.length) {
          for (const e of entries) if (named.has(e.name)) this.state.refusedNames[e.name] = e.sha256
          for (const m of media) if (named.has(m.path)) this.state.refusedNames[m.path] = m.sha256
          entries.splice(0, entries.length, ...entries.filter((e) => !named.has(e.name)))
          media.splice(0, media.length, ...media.filter((m) => !named.has(m.path)))
          for (const p of dels) if (named.has(p)) { delete this.state.files[p]; delete this.state.sent[p] }
          dels = dels.filter((p) => !named.has(p))
          if (clashRefusal(res.body)) {
            this.state.clashNames = [...new Set([...this.state.clashNames, ...inSend.filter((p) => p in this.state.refusedNames)])]
            r.caseClash = [...new Set([...r.caseClash, ...inSend])]
          } else r.badNames = [...new Set([...r.badNames, ...inSend])]
          this.save()
          continue
        }
        // left_out (bad_path from an older server): a subfolder got its own access since this computer's last look
        if (reasonOf(res.body) === 'left_out' || reasonOf(res.body) === 'bad_path') throw new Limited()
        if (reasonOf(res.body) === 'read_only') { this.state.canSend = false; r.unsent += entries.length + media.length + dels.length; return 'ok' }
        this.refusal(res)
      }
      if (!entries.length && !media.length && !dels.length) continue
      const b = res.body as SyncSent
      if (b.needsCombine) return 'combine'
      const byPath = new Map<string, { st: LocalFile; sha256: string }>([...entries.map((e) => [e.name, e] as const), ...media.map((m) => [m.path, m] as const)])
      const done = (p: string) => {
        const f = byPath.get(p)
        if (f) { this.state.files[p] = { ...markOf(f.st, f.sha256), x: this.execOf(p) }; this.state.sent[p] = f.sha256; r.sent++ }
        else if (dels.includes(p)) { delete this.state.files[p]; delete this.state.sent[p]; r.sent++ }
      }
      for (const p of b.applied ?? []) done(local(p))
      // the team file stays, this computer's version is a copy on the team: the receive brings both
      for (const k of b.keptBoth ?? []) done(local(k.path))
      // a type the team files do not keep: not sent again until it changes
      for (const x of b.refused ?? []) { done(local(x.path)); r.problems.push(local(x.path)) }
      // text conflicts (the merge, PR 1b): this computer's version is safe on the team (its pending point); the AI
      // combines it in the team folder. The local file stays as it is until the combined file comes.
      for (const q of b.conflicts ?? []) { const p = local(q); done(p); r.combine.push(p); this.waiting.add(p) }
      // deletes the team did not take (its file changed since this computer had it, or a path now a folder): the team
      // file stays and is no longer this computer's base, so the receive brings it back instead of the delete going
      // out again at every sync
      for (const q of b.notDeleted ?? []) { const p = local(q); if (!dels.includes(p)) continue; delete this.state.files[p]; delete this.state.sent[p]; r.notDeleted++ }
      // 1b: a merge's head holds bytes this computer did not send; its own point is the base, and the receive from
      // there brings the rest (received code, whoever wrote it)
      this.state.head = b.own ?? b.head
      this.save()
    }
    return 'ok'
  }

  /** The executable bit to send: the file's own on macOS and Linux; on Windows (no such bit) the one it came with. */
  private execOf(p: string): boolean {
    if ((this.o.platform ?? process.platform) === 'win32') return this.state.files[p]?.x === true
    try { return (fs.lstatSync(path.join(this.o.root, ...p.split('/'))).mode & 0o111) !== 0 } catch { return false }
  }

  /** the team's hash a file is based on (null: a new file) */
  private baseSha(p: string): string | null {
    const m = this.state.files[p]
    return m && m.size >= 0 ? m.sha256 : (m?.sha256 ?? null)
  }

  /** A large file as an upload session, every chunk sent, not completed: the send places it. Its id. */
  private async upload(f: { path: string; st: LocalFile; sha256: string }, until: number): Promise<string | null> {
    const abs = path.join(this.o.root, ...f.path.split('/'))
    // an upload goes into a folder that is there: its folders first (one that is there answers 409)
    const team = nfc(f.path)
    const segs = team.split('/').slice(0, -1)
    for (let i = 1; i <= segs.length; i++) {
      const made = await this.call(until, () => this.o.http.json('POST', '/api/files/mkdir', { path: `${this.state.folder}/${segs.slice(0, i).join('/')}` }))
      if (made.status !== 201 && made.status !== 409) return null
    }
    const res = await this.call(until, () => this.o.http.json('POST', '/api/upload-sessions', { target: { kind: 'path', path: `${this.state.folder}/${team}`, onExists: 'replace' }, size: f.st.size, sha256: f.sha256 }))
    if (res.status !== 201 && res.status !== 200) return null
    const s = res.body as { id: string; chunkSize?: number; chunkCount?: number }
    const size = s.chunkSize ?? UPLOAD_CHUNK_SIZE
    const count = s.chunkCount ?? Math.ceil(f.st.size / size)
    for (let n = 0; n < count; n++) {
      const chunk = readChunk(abs, n * size, Math.min(size, f.st.size - n * size), f.st)
      const put = await this.call(until, () => this.o.http.put(`/api/upload-sessions/${s.id}/chunks/${n}`, chunk))
      if (put.status !== 200) return null
    }
    return s.id
  }

  // ---------------------------------------------------------------- receive

  private async fetchChanges(chatId: string, since: string | null, until: number): Promise<{ file: string; list: SyncChangesList }> {
    fs.mkdirSync(this.o.tmpDir, { recursive: true, mode: 0o700 })
    const file = path.join(this.o.tmpDir, `changes-${crypto.randomBytes(6).toString('hex')}.zip`)
    const q = `chatId=${encodeURIComponent(chatId)}${since ? `&since=${since}` : ''}`
    const res = await this.call(until, async () => {
      fs.rmSync(file, { force: true })
      const status = await this.o.http.download(`/api/sync/${this.state.syncId}/changes?${q}`, file, 2 * 1024 ** 3)
      let body: any = null
      if (status !== 200) { try { body = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {} }
      return { status, body }
    })
    if (res.status !== 200) { fs.rmSync(file, { force: true }); this.refusal(res) }
    let list: (SyncChangesList) | null = null
    try {
      for (const e of readZipFile(file, { max: (n) => (n === 'changes.json' ? 64 * 1024 * 1024 : 0), maxEntries: 200_000 })) {
        if (e.name === 'changes.json') { list = JSON.parse(e.data.toString('utf8')); break }
      }
    } catch (e) {
      if (!(e instanceof BadReceive)) throw e
      // only changes.json is read here; the files are read once the list is known
    }
    if (!list || !Array.isArray(list.files) || !Array.isArray(list.deletes) || !Array.isArray(list.media)) { fs.rmSync(file, { force: true }); throw new Off('other') }
    return { file, list }
  }

  /** The team's changes since this computer's point; the files that wait for the AI's combine in this chat (undefined:
   * an older server that does not say) */
  private async receive(chatId: string, until: number, r: SyncReport): Promise<string[] | undefined> {
    const got = await this.fetchChanges(chatId, this.state.head, until)
    try { await this.apply(got.file, got.list, r) } finally { fs.rmSync(got.file, { force: true }) }
    return Array.isArray(got.list.waiting) ? got.list.waiting.filter((p): p is string => typeof p === 'string') : undefined
  }

  /** a name for a copy next to `rel`: "index (Team version 2026-12-03 14.05).html" */
  private copyName(rel: string, label: string, taken: (p: string) => boolean): string {
    const dir = dirOf(rel)
    const base = rel.slice(dir ? dir.length + 1 : 0)
    const dot = base.lastIndexOf('.')
    const stem = dot > 0 ? base.slice(0, dot) : base
    const ext = dot > 0 ? base.slice(dot) : ''
    const d = this.o.now?.() ?? new Date()
    const at = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`
    for (let n = 1; n < 100; n++) {
      const name = `${stem} (${label} ${at}${n === 1 ? '' : ` ${n}`})${ext}`
      const p = dir ? `${dir}/${name}` : name
      if (!taken(p)) return p
    }
    return `${dir ? `${dir}/` : ''}${stem} (${label} ${crypto.randomBytes(3).toString('hex')})${ext}`
  }

  /** Is a received path one this computer may write? (the table both ways, no fold collision, Windows names) */
  private writable(p: string, localKeys: Map<string, Set<string>>): boolean {
    if (judgePath(p).kind !== 'ok' || newNameProblem(p)) return false
    if ((this.o.platform ?? process.platform) === 'win32' && (p.split('/').some((s) => WINDOWS_BAD.test(s)) || path.join(this.o.root, p).length > WINDOWS_MAX_PATH)) return false
    // another name on this computer that is the same file on a Mac or Windows (also a case-only rename). A name that is
    // here exactly may be written (a local edit there keeps the team's file beside it), also when a case-sensitive disk
    // holds another spelling too: the answer never depends on the order the disk lists them in
    const parts = p.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const raw = parts.slice(0, i).join('/')
      const had = localKeys.get(pathKey(raw))
      if (had !== undefined && !had.has(raw)) return false
    }
    return true
  }

  private async apply(zipFile: string, teamList: SyncChangesList, r: SyncReport) {
    const scan = await this.scan()
    // online-only files of a cloud app: never read, never written over, never trashed (listed)
    const online = new Set(scan.online)
    r.onlineOnly = scan.online
    // every name here under each key of a Mac or Windows (more than one only on a case-sensitive disk)
    const localKeys = new Map<string, Set<string>>()
    for (const p of [...scan.files.keys(), ...scan.online]) { const parts = p.split('/'); for (let i = 1; i <= parts.length; i++) { const raw = parts.slice(0, i).join('/'); const k = pathKey(raw); const g = localKeys.get(k); if (g) g.add(raw); else localKeys.set(k, new Set([raw])) } }
    // the team's names (NFC) as the real names here: a file here whose name has the same NFC (the one the manifest knows
    // first, then the first by code point) is that file; else the team's name
    const here = new Map<string, string>()
    const onDisk = [...scan.files.keys(), ...scan.online].sort()
    for (const p of onDisk) if (this.state.files[p] && !here.has(nfc(p))) here.set(nfc(p), p)
    for (const p of onDisk) if (!here.has(nfc(p))) here.set(nfc(p), p)
    for (const p of Object.keys(this.state.files)) if (!here.has(nfc(p))) here.set(nfc(p), p)
    // and the folders here: a new team file goes into the folder that is here under another form of its name
    const dirs = new Map<string, string>()
    for (const p of onDisk) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); if (!dirs.has(nfc(d))) dirs.set(nfc(d), d) } }
    const L = (p: string) => {
      const known = here.get(nfc(p))
      if (known !== undefined) return known
      const parts = nfc(p).split('/')
      for (let i = parts.length - 1; i >= 1; i--) { const d = dirs.get(parts.slice(0, i).join('/')); if (d !== undefined) return [d, ...parts.slice(i)].join('/') }
      return p
    }
    const list: SyncChangesList = { ...teamList, files: teamList.files.map((f) => ({ ...f, path: L(f.path) })), deletes: teamList.deletes.map(L), media: teamList.media.map((m) => ({ ...m, path: L(m.path) })) }
    const wanted = new Map(list.files.map((f) => [f.path, f]))
    // two received names that are one file on a Mac or Windows: neither is written
    const clash = new Set(foldCollisions(wanted.keys()).flat())
    // the bytes of the received files (each at most SYNC_ENTRY_MAX)
    const bytes = new Map<string, Buffer>()
    for (const e of readZipFile(zipFile, { max: (n) => (n === 'changes.json' ? 64 * 1024 * 1024 : SYNC_ENTRY_MAX), maxEntries: 200_000 })) {
      if (!e.name.startsWith('files/')) continue
      const p = L(e.name.slice(6))
      const f = wanted.get(p)
      if (f && sha256(e.data) === f.sha256) bytes.set(p, e.data)
    }
    // what each file is now on this computer: its hash only when its stat differs from the manifest
    const localSha = (p: string): string | null => {
      const st = scan.files.get(p)
      if (!st) return null
      const m = this.state.files[p]
      if (m && sameStat(m as never, st)) return m.sha256
      try { return hashOneLink(path.join(this.o.root, ...p.split('/')), st).sha256 } catch { return 'unreadable' }
    }
    const edited = (p: string) => {
      const now = localSha(p)
      const m = this.state.files[p]
      return now !== null && (!m || m.size < 0 ? true : now !== m.sha256)
    }
    const taken = (p: string) => scan.files.has(p) || wanted.has(p) || fs.existsSync(path.join(this.o.root, ...p.split('/')))
    // C1: which received bytes are code this computer did not send itself
    const code: string[] = []
    // copyOf: a copy beside a local edit; again: a file an earlier receive could not write (aside: edited here meanwhile,
    // the local version moves to a copy first)
    const plan: { path: string; data: Buffer; exec: boolean; copyOf?: string; code: boolean; again?: boolean; aside?: boolean }[] = []
    const again = new Map(this.state.again.map((a) => [a.path, a]))
    // a held delete of a path the team has again: not done
    if (this.state.heldDeletes.length) { const back = new Set(list.files.map((f) => f.path)); this.state.heldDeletes = this.state.heldDeletes.filter((p) => !back.has(p)) }
    // received names this computer cannot write because another name here is the same file (a case-only rename): the
    // old name is not trashed by the delete that comes with the rename
    const refusedKeys = new Set<string>()
    // a case-only rename from the team (Readme.md deleted, README.md received, the same folder): the file here takes the
    // new name first when it has no edit of its own here, so the delete that comes with it never removes it (on a Mac
    // or Windows both names are one file) and the new spelling arrives. An edited file keeps its old name (above).
    const respelt = new Set<string>()
    const gone = new Set(list.deletes)
    for (const f of list.files) {
      const names = localKeys.get(pathKey(f.path))
      const had = names?.size === 1 ? [...names][0] : undefined
      if (had === undefined || had === f.path || !gone.has(had) || !scan.files.has(had) || online.has(had) || this.waiting.has(f.path)) continue
      if (had.slice(0, had.lastIndexOf('/') + 1) !== f.path.slice(0, f.path.lastIndexOf('/') + 1) || edited(had)) continue
      // a case-sensitive disk can hold both spellings: a file here under the new one is never renamed over (the old
      // behaviour then: the received name is refused next to it, nothing here is lost). On a Mac or Windows the new
      // spelling finds the old file itself (the same file id), which is the rename this is for
      if (scan.files.has(f.path) || online.has(f.path)) continue
      try {
        const oldSt = fs.lstatSync(path.join(this.o.root, ...had.split('/')))
        const there = (() => { try { return fs.lstatSync(path.join(this.o.root, ...f.path.split('/'))) } catch { return null } })()
        if (there && (there.ino !== oldSt.ino || there.dev !== oldSt.dev)) continue
        fs.renameSync(path.join(this.o.root, ...had.split('/')), path.join(this.o.root, ...f.path.split('/')))
        const st = fs.lstatSync(path.join(this.o.root, ...f.path.split('/')))
        scan.files.delete(had)
        scan.files.set(f.path, statOf(st))
        localKeys.set(pathKey(f.path), new Set([f.path]))
        const m = this.state.files[had]
        delete this.state.files[had]
        if (m) this.state.files[f.path] = m
        respelt.add(had)
      } catch { /* left as it was: the old name stays (refused below) */ }
    }
    for (const f of list.files) {
      if (this.waiting.has(f.path) || online.has(f.path)) continue
      // a team file whose name was made before the rule for new names (`What is RAG?.md`): stays on the team, never
      // written on a computer (Windows cannot have it), listed
      if (newNameProblem(f.path)) { if (!r.badNames.includes(f.path)) r.badNames.push(f.path); continue }
      const data = bytes.get(f.path)
      if (data && !clash.has(f.path) && !this.writable(f.path, localKeys)) refusedKeys.add(pathKey(f.path))
      if (!data || clash.has(f.path) || !this.writable(f.path, localKeys)) { r.problems.push(f.path); continue }
      // a file with the exec bit is code, never media; media are never written with the bit
      const isCode = f.exec || mediaKind(f.path, data.subarray(0, 64)) === null
      const echo = this.state.sent[f.path] === f.sha256
      if (echo) delete this.state.sent[f.path]
      const now = localSha(f.path)
      if (now === f.sha256) { const st = scan.files.get(f.path)!; this.state.files[f.path] = markOf(st, f.sha256); this.dropAgainOf(f.path); continue }
      // the team file is the one this computer has as its base (a list counted from the start lists every file): a
      // local edit or delete is sent, no copy is made and a deleted file does not come back
      const had = this.state.files[f.path]
      if (had && had.size >= 0 && had.sha256 === f.sha256) { this.dropAgainOf(f.path); continue }
      if (again.has(f.path)) {
        // not written by an earlier receive: the team's newer file replaces the one waiting
        again.delete(f.path)
        plan.push({ path: f.path, data, exec: isCode && f.exec, code: isCode, again: true, aside: now !== null && edited(f.path) })
        if (isCode) code.push(f.path)
        continue
      }
      // "Combine" at the first link: where both have a file, this computer's version stays and is sent
      if (now !== null && this.state.files[f.path] && this.state.files[f.path]!.size < 0) continue
      if (now !== null && edited(f.path)) {
        // a local edit not sent yet: the received file goes beside it
        const copy = this.copyName(f.path, this.o.words.teamCopy, taken)
        plan.push({ path: copy, data, exec: isCode && f.exec, copyOf: f.path, code: isCode })
        if (isCode) code.push(copy)
        continue
      }
      plan.push({ path: f.path, data, exec: isCode && f.exec, code: isCode })
      if (isCode && !echo) code.push(f.path)
    }
    // a list counted from the start (`since` null: the first receive, or the team's history started again and this
    // computer's point is gone): a file this computer had that the team no longer has is not deleted here (nothing local
    // is deleted without asking) and never sent back as new; it stays on this computer only
    if (list.since === null) {
      const onTeam = new Set([...list.files.map((f) => f.path), ...list.media.map((m) => m.path)])
      const only = new Set(this.state.localOnly.filter((p) => !onTeam.has(p)))
      for (const [p, m] of Object.entries(this.state.files)) {
        if (m.size < 0 || onTeam.has(p)) continue
        delete this.state.files[p]
        delete this.state.sent[p]
        if (scan.files.has(p)) only.add(p)
      }
      this.state.localOnly = [...only]
    } else if (this.state.localOnly.length) {
      // the team has the path again: it is an ordinary file of the folder from now on
      const back = new Set(list.files.map((f) => f.path))
      this.state.localOnly = this.state.localOnly.filter((p) => !back.has(p))
    }
    let deletes = list.deletes.filter((p) => !this.waiting.has(p) && !respelt.has(p) && judgePath(p).kind === 'ok')
    // the old name of a case-only rename this computer could not take, and an online-only file: kept here, never sent
    // again as the team's file (on this computer only)
    const keepHere = deletes.filter((p) => refusedKeys.has(pathKey(p)) || online.has(p))
    if (keepHere.length) {
      for (const p of keepHere) { delete this.state.files[p]; delete this.state.sent[p] }
      this.state.localOnly = [...new Set([...this.state.localOnly, ...keepHere])]
      deletes = deletes.filter((p) => !keepHere.includes(p))
    }
    // files an earlier receive could not write, not in this list: tried again (a delete of one: the delete decides)
    for (const p of deletes) if (again.delete(p)) this.dropAgainOf(p)
    for (const a of again.values()) {
      if (online.has(a.path)) continue
      const data = this.o.store.again(this.o.key, a.sha256)
      if (!data) { this.dropAgainOf(a.path); r.problems.push(a.path); continue }
      const now = localSha(a.path)
      if (now === a.sha256) { this.state.files[a.path] = markOf(scan.files.get(a.path)!, a.sha256); this.dropAgainOf(a.path); continue }
      const isCode = a.exec || mediaKind(a.path, data.subarray(0, 64)) === null
      plan.push({ path: a.path, data, exec: a.exec, code: isCode, again: true, aside: now !== null && edited(a.path) })
      if (isCode) code.push(a.path)
    }
    for (const p of deletes) if (scan.files.has(p) && !edited(p)) code.push(p)
    // a restore on the team brings back other people's bytes, also to the person who pressed it (PR 3: `restores`)
    if (Array.isArray(list.restores) && list.restores.length) code.push('*', ...list.files.map((f) => f.path))
    // the flag is on disk before the hold check and before any file is written: a run that checks the flags after this
    // sees it, and a run that checked them before is registered by then, so the check below holds the code (M4)
    if (code.length) this.setFlag(code)
    // C2: received code and deletes wait while a process runs in or around the folder (or a run waits to be typed there)
    const hold = (plan.some((x) => x.code) || deletes.some((p) => scan.files.has(p))) && (await this.o.running())
    // the receive journal is on disk before any file is written
    this.state.receiving = plan.filter((x) => !(hold && x.code)).map((x) => ({ path: x.path, sha256: sha256(x.data) }))
    this.save()
    for (const x of plan) {
      // a file waiting from an earlier receive is not held: it waits where it is, with the team's newest bytes
      if (hold && x.code && x.again) { this.keepAgain(x.path, x.data, x.exec); continue }
      if (x.aside) {
        // edited here while it waited: the local version stays as a copy, so it is never sent back over the team's file
        try { safeRename(this.o.root, x.path, this.copyName(x.path, this.o.words.yourCopy, taken)) } catch (e) {
          if (!(e instanceof UnsafePath) && !(e as NodeJS.ErrnoException).code) throw e
          r.problems.push(x.path)
          this.keepAgain(x.path, x.data, x.exec)
          continue
        }
      }
      if (hold && x.code) {
        this.o.store.hold(this.o.key, sha256(x.data), x.data)
        this.state.held = [...this.state.held.filter((h) => h.path !== x.path), { path: x.path, sha256: sha256(x.data), exec: x.exec }]
        continue
      }
      this.write(x.path, x.data, x.exec, !!x.copyOf, r, undefined, x.copyOf ?? x.path)
    }
    for (const p of deletes) {
      if (!scan.files.has(p)) { delete this.state.files[p]; continue }
      if (hold) {
        // done when nothing runs (releaseHeld): the manifest keeps the file meanwhile, so it is not sent as changed
        if (!this.state.heldDeletes.includes(p)) this.state.heldDeletes.push(p)
        continue
      }
      try {
        if (edited(p)) {
          // deleted on the team (or a restore removed it), changed here: the local version stays as a copy, so it is
          // never sent back as the file
          const copy = this.copyName(p, this.o.words.yourCopy, taken)
          safeRename(this.o.root, p, copy)
        } else {
          await safeTrash(this.o.root, p, this.o.trash, this.o.store.fallbackTrash)
          r.trashed++
          r.received++
        }
        delete this.state.files[p]
        delete this.state.sent[p]
      } catch (e) {
        if (!(e instanceof UnsafePath) && !(e as NodeJS.ErrnoException).code) throw e
        r.problems.push(p)
      }
    }
    // media and large files: listed, fetched only on request (getMedia)
    const media: SyncState['media'] = []
    for (const m of list.media) {
      if (judgePath(m.path).kind !== 'ok') continue
      if (newNameProblem(m.path)) { if (!r.badNames.includes(m.path)) r.badNames.push(m.path); continue }
      const now = localSha(m.path)
      if (now === m.sha256) { const st = scan.files.get(m.path); if (st && !this.state.files[m.path]) this.state.files[m.path] = markOf(st, m.sha256); continue }
      // deleted here on purpose (sent as a delete) or changed here: not listed
      if (this.state.files[m.path] && (now === null || edited(m.path))) continue
      media.push({ path: m.path, size: m.size, sha256: m.sha256 })
    }
    this.state.media = media
    this.state.leftOut = list.leftOut ?? this.state.leftOut
    r.limitedHere = this.limitedHere(scan)
    if (list.full) r.full = list.full
    this.state.head = list.head
    this.state.receiving = []
    this.save()
  }

  /** Write one received file (H3); the manifest gets it. A failed write lists the path; with `orig` (the team path it
   * stands for) its bytes wait in state.again and are written at the next receive. */
  private write(rel: string, data: Buffer | { file: string }, exec: boolean, fresh: boolean, r: SyncReport, known?: string, orig?: string): boolean {
    const sha = known ?? sha256(data as Buffer)
    try {
      const st = safeWrite(this.o.root, rel, data, { exec, fresh })
      this.state.files[rel] = { ...markOf(st, sha), x: exec }
      if (orig) this.dropAgainOf(orig)
      r.received++
      return true
    } catch (e) {
      if (!(e instanceof UnsafePath) && !(e as NodeJS.ErrnoException).code) throw e
      r.problems.push(rel)
      if (orig && data instanceof Uint8Array) this.keepAgain(orig, data, exec)
      return false
    }
  }

  /** a received file that could not be written: its bytes wait for the next receive (see the header) */
  private keepAgain(p: string, data: Buffer, exec: boolean) {
    const sha = sha256(data)
    this.dropAgainOf(p)
    this.o.store.keepAgain(this.o.key, sha, data)
    this.state.again.push({ path: p, sha256: sha, exec })
  }

  private dropAgainOf(p: string) {
    const a = this.state.again.find((x) => x.path === p)
    if (!a) return
    this.state.again = this.state.again.filter((x) => x.path !== p)
    if (!this.state.again.some((x) => x.sha256 === a.sha256)) this.o.store.dropAgain(this.o.key, a.sha256)
  }

  /** Held code and deletes are done when nothing runs in or around the folder; the flag is set again then (C1). */
  private async releaseHeld(r: SyncReport) {
    if (!this.holding || (await this.o.running())) return
    const held = this.state.held
    const dels = this.state.heldDeletes
    this.setFlag([...held.map((h) => h.path), ...dels])
    this.state.receiving = held.map((h) => ({ path: h.path, sha256: h.sha256 }))
    this.save()
    const scan = await this.scan()
    for (const h of held) {
      const data = this.o.store.held(this.o.key, h.sha256)
      if (!data) { r.problems.push(h.path); continue }
      const st = scan.files.get(h.path)
      const m = this.state.files[h.path]
      let local: string | null = null
      if (st) { try { local = m && sameStat(m as never, st) ? m.sha256 : hashOneLink(path.join(this.o.root, ...h.path.split('/')), st).sha256 } catch { local = 'unreadable' } }
      if (local === h.sha256) continue
      const editedHere = local !== null && (!m || local !== m.sha256)
      const target = editedHere ? this.copyName(h.path, this.o.words.teamCopy, (p) => scan.files.has(p) || fs.existsSync(path.join(this.o.root, ...p.split('/')))) : h.path
      this.write(target, data, h.exec, editedHere, r, undefined, h.path)
    }
    for (const p of dels) {
      const st = scan.files.get(p)
      const m = this.state.files[p]
      if (!st) { delete this.state.files[p]; continue }
      let local: string | null = null
      try { local = m && sameStat(m as never, st) ? m.sha256 : hashOneLink(path.join(this.o.root, ...p.split('/')), st).sha256 } catch { local = 'unreadable' }
      try {
        if (!m || local !== m.sha256) {
          // changed here meanwhile: the local version stays as a copy (as at a receive)
          safeRename(this.o.root, p, this.copyName(p, this.o.words.yourCopy, (x) => scan.files.has(x) || fs.existsSync(path.join(this.o.root, ...x.split('/')))))
        } else {
          await safeTrash(this.o.root, p, this.o.trash, this.o.store.fallbackTrash)
          r.trashed++
          r.received++
        }
        delete this.state.files[p]
        delete this.state.sent[p]
      } catch (e) {
        if (!(e instanceof UnsafePath) && !(e as NodeJS.ErrnoException).code) throw e
        r.problems.push(p)
      }
    }
    this.state.heldDeletes = []
    this.state.held = []
    this.state.receiving = []
    this.o.store.dropHeld(this.o.key)
    this.save()
  }

  /** Fetch the listed media (the pane's one press). Each is checked by its hash; code among them sets the flag. */
  getMedia(until = Date.now() + 60_000): Promise<number> {
    return this.locked(async () => {
      let n = 0
      const r = emptyReport()
      fs.mkdirSync(this.o.tmpDir, { recursive: true, mode: 0o700 })
      for (const m of [...this.state.media]) {
        const file = path.join(this.o.tmpDir, `media-${crypto.randomBytes(6).toString('hex')}`)
        try {
          const status = await this.call(until, async () => ({ status: await this.o.http.download(`/api/files/download?path=${encodeURIComponent(`${this.state.folder}/${nfc(m.path)}`)}`, file, m.size), body: null }))
          if (status.status !== 200) continue
          const h = hashOneLink(file)
          if (h.sha256 !== m.sha256) continue
          const isCode = mediaKind(m.path, h.head) === null
          // code among them: the flag first, then it waits (stays listed) while a process runs in or around the folder or
          // a run waits to be typed there
          if (isCode) this.setFlag([m.path])
          if (isCode && (await this.o.running())) continue
          const scan = await this.scan()
          const st = scan.files.get(m.path)
          const mk = this.state.files[m.path]
          const editedHere = !!st && (!mk || !sameStat(mk as never, st))
          const target = editedHere ? this.copyName(m.path, this.o.words.teamCopy, (p) => scan.files.has(p)) : m.path
          if (this.write(target, { file }, false, editedHere, r, h.sha256)) { n++; this.state.media = this.state.media.filter((x) => x.path !== m.path) }
        } finally {
          fs.rmSync(file, { force: true })
        }
      }
      this.save()
      return n
    })
  }
}
