// The team page's downloads go straight into the computer's Downloads folder, with no save window (QA TC-4638,
// docs/decisions/20261117-desktop-direct-downloads.md): Download on a room's file, a chat's attachment, a file in Files,
// a preview, an export the page made itself (a blob), and 이미지 저장 in the right-click menu. All of them reach the
// team's app session as one `will-download`. The name is cleaned and never replaces a file (common/downloads.ts).
// When a download ends the page is told (bridge:download) and shows its own notice; "Show in folder" comes back as
// the download's number only: the page never names a path, and only a file this app saved is shown.
// A page that also listens for progress (docs/decisions/20261212-download-progress.md) hears each download start
// (bridge:download-start, with the address it asked for, before redirects) and how far it is (bridge:download-progress,
// at most every PROGRESS_MS); it may cancel a running one and open a saved one (열기) by its number. 열기 is offered and
// done only for the types opensSafely allows, a file whose downloaded mark was written (Linux has none), after a real
// mouse press or key on the team page within PERSON_INPUT_MS, once, and while the file is the one that was saved (same
// size and modified time). The app window shows the running downloads on the taskbar or the Dock (progressBar).
//
// The save window stays, as before, when: the page has not said it shows the notice (a team server from before this:
// a file would land with no word), the Mac App Store build (it may not write to Downloads without the window), the
// folder cannot be used, the file is of a type that runs code (common/downloads.ts runsCode), or the page already saved
// DIRECT_SAVES_MAX files within DIRECT_SAVES_WINDOW_MS. A saved file gets the "downloaded from the internet" mark that
// Electron does not add by itself (the Mac's quarantine, Windows' Zone.Identifier), so the system still asks before it
// opens something risky.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, statSync, writeFile } from 'node:fs'
import { basename } from 'node:path'
import { PRODUCT } from '@mycel/shared/product'
import type { Session, WebContents } from 'electron'
import { SaveBurst, downloadOutcome, opensSafely, pickDownloadPath, quarantineValue, runsCode, zoneIdentifierText } from '../common/downloads'
import { PERSON_INPUT_MS } from '../common/work-consent'
import { debug } from './debug'

// Electron is loaded only where it is used (show), so a test can load this file with no Electron mock
const electron = (): typeof import('electron') => require('electron')

/** What the page hears when a download ends (DesktopBridge.downloads.onDone); `open`: 열기 may be offered. */
export interface DownloadDone { id: number; name: string; ok: boolean; open?: boolean }
/** A download began (DesktopBridge.downloads.onStart): `url` is the address the page asked for (the first of the
 * redirect chain); `direct: false` when it took the save window (nothing more is told then). `total` 0 = unknown. */
export interface DownloadStart { id: number; url: string; name: string; total: number; direct: boolean }
/** How far a direct download is (DesktopBridge.downloads.onProgress); `total` 0 = unknown. */
export interface DownloadProgress { id: number; received: number; total: number; cancelled?: boolean }

/** How many finished downloads "Show in folder" still knows. */
const REMEMBERED = 50
/** progress is told at most this often (and the taskbar / Dock bar moves as often) */
export const PROGRESS_MS = 250

/**
 * Marks a saved file as downloaded, as a browser does: the Mac's com.apple.quarantine (Gatekeeper asks before it opens
 * an app or script) or Windows' Zone.Identifier (SmartScreen, Office's Protected View). Never throws: a failure is
 * logged. True when the mark was written (never on Linux, which has none).
 */
export function markDownloaded(path: string, o: { url?: string; referrer?: string; platform?: NodeJS.Platform; now?: number } = {}): Promise<boolean> {
  const platform = o.platform ?? process.platform
  return new Promise((done) => {
    try {
      if (platform === 'darwin') {
        execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', quarantineValue(o.now ?? Date.now(), PRODUCT.displayName), path], (err) => {
          if (err) debug('downloads quarantine', err.message)
          done(!err)
        })
      } else if (platform === 'win32') {
        writeFile(`${path}:Zone.Identifier`, zoneIdentifierText({ url: o.url, referrer: o.referrer }), (err) => {
          if (err) debug('downloads zone', err.message)
          done(!err)
        })
      } else done(false)
    } catch (err) {
      debug('downloads mark', err)
      done(false)
    }
  })
}

/** what an open() checks the file against: the size and modified time it had when it was saved */
type FileStamp = { size: number; mtimeMs: number }
const stampOf = (path: string): FileStamp | null => {
  try {
    const st = statSync(path)
    return st.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null
  } catch {
    return null
  }
}

/** `owner`: the id of the page (webContents) that started it, null once that page loaded another page (a reload, a
 * team switch): only that page, before it navigates, may show, open or cancel it by its number */
interface Saved { path: string; stamp: FileStamp | null; open: boolean; opened: boolean; owner: number | null }
interface Running { item: Electron.DownloadItem; received: number; total: number; owner: number | null }

export class DirectDownloads {
  /** paths downloads are on their way to (lower case: the Mac's and Windows' folders do not tell case apart) */
  private inFlight = new Set<string>()
  private saved = new Map<number, Saved>()
  private running = new Map<number, Running>()
  private ready = new WeakSet<WebContents>()
  private progressReady = new WeakSet<WebContents>()
  private watched = new WeakSet<WebContents>()
  private bursts = new WeakMap<WebContents, SaveBurst>()
  private next = 1

  /**
   * `dir`: the Downloads folder, or null where the save window stays (the Mac App Store build). `lastInput`: when the
   * person last pressed a key or the mouse on the team page (Electron's input events; 0 = never: open() refuses).
   * `progressBar`: the share of the running downloads (0..1), null while none has a known size, -1 when none runs.
   * `mark`, `mas`, `platform`, `now`, `stamp` and `openPath` stand in for the real ones in a test.
   */
  constructor(private o: {
    dir: () => string | null
    mark?: typeof markDownloaded
    mas?: boolean
    platform?: NodeJS.Platform
    lastInput?: () => number
    progressBar?: (fraction: number | null) => void
    now?: () => number
    stamp?: (path: string) => FileStamp | null
    openPath?: (path: string) => void
  }) {}

  private now() {
    return (this.o.now ?? Date.now)()
  }

  private watch(wc: WebContents) {
    if (this.watched.has(wc)) return
    this.watched.add(wc)
    const id = wc.id
    wc.on('did-navigate', () => {
      this.ready.delete(wc)
      this.progressReady.delete(wc)
      // the page that knew these numbers is gone: the next page (another team's, too) may not show, open or cancel them
      for (const s of this.saved.values()) if (s.owner === id) s.owner = null
      for (const r of this.running.values()) if (r.owner === id) r.owner = null
    })
  }

  /** The page shows the notice (it listens to bridge:download); until its next page load. */
  pageReady(wc: WebContents) {
    this.ready.add(wc)
    this.watch(wc)
  }

  /** The page also shows progress (it listens to bridge:download-start and -progress); until its next page load. */
  pageProgressReady(wc: WebContents) {
    this.progressReady.add(wc)
    this.watch(wc)
  }

  /** Once for each team session. */
  attach(ses: Session) {
    ses.on('will-download', (_e, item, wc) => {
      const url = item.getURL()
      const referrer = wc && !wc.isDestroyed() ? wc.getURL() : ''
      const tells = () => !!wc && !wc.isDestroyed() && this.progressReady.has(wc)
      /** the address the page asked for: a redirect (a signed link) does not change what the page matches */
      const asked = (() => {
        try {
          return item.getURLChain?.()[0] || url
        } catch {
          return url
        }
      })()
      const total = () => {
        try {
          return Math.max(0, item.getTotalBytes?.() ?? 0)
        } catch {
          return 0
        }
      }
      /** set below when the app saves it itself (no save window) */
      let direct: { id: number; key: string; picked: string } | null = null
      // every finished download is marked, the ones the person saved through the save window too (a runnable file
      // goes that way); the Mac App Store sandbox marks its own files
      item.once('done', async (_done, state) => {
        if (direct) {
          this.inFlight.delete(direct.key)
          this.running.delete(direct.id)
          this.bar()
        }
        const outcome = downloadOutcome(state)
        const at = item.getSavePath() || direct?.picked || ''
        let marked = false
        if (outcome === 'saved' && at && !(this.o.mas ?? process.mas)) marked = (await (this.o.mark ?? markDownloaded)(at, { url, referrer })) === true
        // cancelled (취소 on the notice, or the app's own): a page that shows progress drops its notice, quietly
        if (direct && !outcome && wc && !wc.isDestroyed() && this.progressReady.has(wc)) wc.send('bridge:download-progress', { id: direct.id, received: 0, total: 0, cancelled: true } satisfies DownloadProgress)
        if (!direct || !outcome || !wc) return
        const { id } = direct
        let open = false
        if (outcome === 'saved') {
          const stamp = (this.o.stamp ?? stampOf)(at)
          // 열기: an allowed type, and the mark is there (Linux has no mark: the type alone)
          open = !!stamp && opensSafely(basename(at), this.o.platform ?? process.platform) && (marked || (this.o.platform ?? process.platform) === 'linux')
          this.saved.set(id, { path: at, stamp, open, opened: false, owner: wc.isDestroyed() ? null : wc.id })
          for (const old of this.saved.keys()) {
            if (this.saved.size <= REMEMBERED) break
            this.saved.delete(old)
          }
        }
        // the saved name, "(1)" and all: the person has to know which file it is
        if (!wc.isDestroyed()) wc.send('bridge:download', { id, name: basename(at), ok: outcome === 'saved', ...(open ? { open: true } : {}) } satisfies DownloadDone)
      })

      /** the save window: the page hears it began (it drops its notice), nothing more */
      const viaWindow = () => {
        if (tells()) wc!.send('bridge:download-start', { id: this.next++, url: asked, name: basename(item.getFilename() || ''), total: total(), direct: false } satisfies DownloadStart)
      }
      let dir: string | null = null
      try {
        dir = this.o.dir()
      } catch {
        dir = null
      }
      if (!dir || !wc || wc.isDestroyed() || !this.ready.has(wc)) return viaWindow()
      // a file that runs code is never dropped without the person choosing it
      if (runsCode(item.getFilename())) return viaWindow()
      let path: string | null = null
      try {
        mkdirSync(dir, { recursive: true })
        path = pickDownloadPath(dir, item.getFilename(), (p) => this.inFlight.has(p.toLowerCase()) || existsSync(p))
      } catch (err) {
        debug('downloads folder', err)
      }
      if (!path) return viaWindow()
      // many files at once from one page: the save window again (a browser asks before "multiple downloads")
      let burst = this.bursts.get(wc)
      if (!burst) this.bursts.set(wc, (burst = new SaveBurst()))
      if (!burst.take()) return viaWindow()
      const key = path.toLowerCase()
      this.inFlight.add(key)
      item.setSavePath(path)
      const id = this.next++
      direct = { id, key, picked: path }
      const run: Running = { item, received: 0, total: total(), owner: wc.id }
      this.running.set(id, run)
      if (tells()) wc.send('bridge:download-start', { id, url: asked, name: basename(path), total: run.total, direct: true } satisfies DownloadStart)
      this.bar()
      let told = 0
      // an interrupted download that cannot go on frees its name at once (Chromium removes the part that arrived)
      item.on('updated', (_e, state) => {
        if (state === 'interrupted' && !item.canResume()) this.inFlight.delete(key)
        if (state !== 'progressing' || !this.running.has(id)) return
        try {
          run.received = item.getReceivedBytes?.() ?? 0
        } catch {
          run.received = 0
        }
        run.total = total()
        const now = this.now()
        if (now - told < PROGRESS_MS) return
        told = now
        if (tells()) wc.send('bridge:download-progress', { id, received: run.received, total: run.total } satisfies DownloadProgress)
        this.bar()
      })
    })
  }

  /** the taskbar's / Dock's bar: the share of the running direct downloads with a known size */
  private bar() {
    const set = this.o.progressBar
    if (!set) return
    const all = [...this.running.values()]
    if (!all.length) return set(-1)
    const known = all.filter((r) => r.total > 0)
    if (!known.length) return set(null)
    const total = known.reduce((n, r) => n + r.total, 0)
    const received = known.reduce((n, r) => n + Math.min(r.received, r.total), 0)
    set(Math.min(1, received / total))
  }

  /** 취소 on the page's notice: a running direct download of that number stops (the notice says nothing more); only
   * for the page that started it (`from`: its webContents id), before it navigated. */
  cancel(id: number, from: number) {
    const r = this.running.get(id)
    if (!r || r.owner === null || r.owner !== from) return
    try {
      r.item.cancel()
    } catch (err) {
      debug('downloads cancel', err)
    }
  }

  /**
   * 열기 on the page's notice (`from`: the asking page's webContents id; only the page that started it, before it
   * navigated): the saved file opens in the computer's app for it, only when it may be offered (an
   * allowed type, marked), the person really pressed the mouse or a key on the team page just now, it was not opened
   * from the notice before, and it is still the file that was saved. True when it opened.
   */
  open(id: number, from: number): boolean {
    const s = this.saved.get(id)
    if (!s || s.owner === null || s.owner !== from || !s.open || s.opened || !s.stamp) return false
    const at = this.o.lastInput?.() ?? 0
    if (!at || this.now() - at > PERSON_INPUT_MS) return false
    const now = (this.o.stamp ?? stampOf)(s.path)
    if (!now || now.size !== s.stamp.size || now.mtimeMs !== s.stamp.mtimeMs) return false
    s.opened = true
    if (this.o.openPath) this.o.openPath(s.path)
    else
      void electron()
        .shell.openPath(s.path)
        .then((err) => err && debug('downloads open', err))
    return true
  }

  /** The window closes: its taskbar / Dock bar goes. */
  clearBar() {
    this.o.progressBar?.(-1)
  }

  /** "Show in folder" on the page's notice: the file in its folder, or the Downloads folder when it was moved since; only
   * for the page that started it (`from`), before it navigated. */
  show(id: number, from: number) {
    const s = this.saved.get(id)
    if (!s || s.owner === null || s.owner !== from) return
    const path = s.path
    if (existsSync(path)) electron().shell.showItemInFolder(path)
    else {
      try {
        const dir = this.o.dir()
        if (dir) void electron().shell.openPath(dir)
      } catch {
        // no folder to open
      }
    }
  }
}
