// HTML -> PDF, printed by a headless Chromium on the team server exactly as a browser prints the page (docs/DECISIONS.md
// "HTML to PDF"): make_file with an .html `source` and format pdf (tools/make-file.ts), and the file preview's
// "PDF로 저장" (POST /api/files/html-pdf, team-files/html-pdf-save.ts). Backgrounds and colours on, the page's own
// `@page` size and margins (A4 when it names none), its page breaks, merged cells, the server's Korean fonts.
//
// The page is untrusted (a file from the web, an email, another person), so the browser is locked down in layers:
// - It runs in the converters' isolation (tools/isolate.ts): sandbox-exec with no network on macOS (with the print's
//   tighter rules: no Mach services but its own, no LaunchServices, no Apple events), bwrap with its own empty network
//   namespace on Linux (in production in a cgroup leaf of its own, system/cgroups.ts S/print, never the converters'),
//   as the server account, never root. Its only writable place is an empty work folder; it reads neither the team
//   folder nor the server's data.
// - It never loads anything by itself. The page is served from a made-up origin (ORIGIN, the reserved .invalid name)
//   through the DevTools protocol's Fetch interception: the server answers every request. The page's own address gives
//   the page; a path under it gives a team file only when it is an image, a stylesheet or a font and `asset()` (the
//   caller: the person's normal authorize path) gives it. Everything else is refused: other origins, localhost and the
//   server's own API, file:, a path that leaves the person's access. data: and blob: stay (they load nothing).
// - The host resolver resolves nothing (`MAP * ~NOTFOUND`), so not even a host name leaves (link hints, prefetch).
// - The page gets a CSP that allows only ORIGIN, data: and blob:, no scripts, frames only from ORIGIN, no forms.
// - JavaScript is off (`scriptEnabled=false`, Emulation.setScriptExecutionDisabled, CSP script-src 'none'): a quote or a
//   report is HTML and CSS; scripts are the browser's largest attack surface (V8) and could only add content the server
//   cannot check. A page that has scripts is still printed; the result says they did not run.
// - Limits (HTML_PDF_LIMITS): one render per person at a time and renderParallel() on the server (one more per person
//   may wait, QUEUE_MAX in all), a time limit for the whole render, memory and disk limits for the browser, at most
//   200 pages (one page more is asked for, so a longer page is refused, not cut), at most 50 MB of PDF, make_file's image
//   limits for the page's files, and a budget for every byte and request the server answers (repeats counted).
// - Only a browser in a folder nobody else can change (trustedBrowser), and never as root.
// The browser is found, not shipped (findPdfBrowser): an explicit MYCEL_HTML_PDF_BROWSER, the promo video's
// chrome-headless-shell (HYPERFRAMES_BROWSER_PATH, or the one its CLI fetched on a development Mac), or Debian's
// chromium (the hosted image and a server with the dev environment have it: scripts/dev-env/srt/install-srt.sh).
// Without one, HTML -> PDF is not offered and says why.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { REPO_ROOT } from '../app-config'
import { bundledFontDir } from '../config'
import { dirBytes, isolatedCommand, isolation, makeWorkDir, treeRssKiB } from '../tools/isolate'
import { killPrintLeaf, makePrintLeaf, PRINT_ONE_MIB, printCgroup, printCgroupState, printLeafPeak } from '../system/cgroups'
import { sanitizePdfLinks } from './pdf-links'
import { killTree } from '../system/kill-tree'
import { HeavyJobError, heavyJobs } from '../system/heavy-jobs'

/** The address the page has in the browser: a reserved name (RFC 2606) that never resolves. */
export const ORIGIN = 'https://html-pdf.invalid'
export const HTML_PDF_LIMITS = {
  timeoutMs: 60_000,
  maxPages: 200,
  maxPdfBytes: 50 * 1024 * 1024,
  maxHtmlBytes: 10 * 1024 * 1024,
  maxAssets: 200,
  maxAssetBytes: 20 * 1024 * 1024,
  maxAssetsBytes: 100 * 1024 * 1024,
  /** bytes handed to the browser in all, every repeat of a file counted (the page asking for one picture under many
   * addresses), and the requests answered */
  maxSentBytes: 200 * 1024 * 1024,
  maxRequests: 2_000,
  /** the browser's processes' resident memory added up (shared pages count once per process: about twice what they
   * really use, measured with Debian's chromium); in production the converter cgroup's memory.max is the real limit */
  maxRssMiB: 2048,
  /** the work folder (the browser's profile and temporary files) */
  maxWorkBytes: 256 * 1024 * 1024,
}
export type HtmlPdfLimits = typeof HTML_PDF_LIMITS
/** renders running at the same time on the server at most; more wait */
export const RENDER_PARALLEL = 2
/** In Linux production prints run in their own cgroup (system/cgroups.ts S/print, never the converters'), which holds
 * one or two of them by the machine's memory; elsewhere two. MYCEL_RENDER_PARALLEL (1 or 2; the Docker entrypoint
 * writes 1, docs/decisions/20261124-doc-kit-docker.md) lowers it where nothing else limits a render's memory: a
 * container has no cgroup per render, so a print and a Word, PowerPoint or Excel page view go one at a time there. */
export const renderParallel = (env: Record<string, string | undefined> = process.env): number => {
  const p = printCgroup()
  const n = p ? Math.max(1, Math.min(RENDER_PARALLEL, p.parallel)) : RENDER_PARALLEL
  const cap = Number(env.MYCEL_RENDER_PARALLEL)
  return Number.isInteger(cap) && cap >= 1 ? Math.min(n, cap) : n
}
/** the print's OOM score in its leaf: under memory pressure in the server's cgroup the browser goes before the
 * converters (500) and the server */
export const PRINT_OOM_SCORE_ADJ = 900
/** renders waiting; more are refused as busy */
export const QUEUE_MAX = 10
const WAIT_MAX_MS = 120_000

/** What a page may load from the team folder, by extension: pictures, stylesheets and fonts. Never another page, a
 * script or a document (an iframe of another team file would print it). */
const ASSET_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  ico: 'image/x-icon', svg: 'image/svg+xml', css: 'text/css', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
}
export const assetMime = (p: string): string | null => {
  const m = /\.([a-z0-9]+)$/i.exec(p)
  return m ? ASSET_MIME[m[1]!.toLowerCase()] ?? null : null
}

/** The page's own CSP (a second layer under the interception): only ORIGIN, data: and blob:, no scripts, no forms.
 * Pictures from anywhere reach the interception, which answers them with the preview's grey placeholder (never the
 * network), so the PDF shows what the file preview shows (web/src/lib/frame-files.ts) and not a broken-image mark. */
export const PAGE_CSP = [
  "default-src 'none'", 'img-src * data: blob:', `style-src ${ORIGIN} 'unsafe-inline'`, `font-src ${ORIGIN} data: blob:`,
  `media-src ${ORIGIN} data: blob:`, `frame-src ${ORIGIN}`, "script-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
  "connect-src 'none'", "worker-src 'none'", "manifest-src 'none'",
].join('; ')

/** The grey box with a picture mark that stands in for a picture the page may not have (the file preview's
 * PLACEHOLDER, web/src/lib/frame-files.ts) */
export const PLACEHOLDER_SVG = "<svg xmlns='http://www.w3.org/2000/svg' width='160' height='120' viewBox='0 0 160 120'><rect width='160' height='120' fill='#e7e5e4'/>" +
  "<circle cx='66' cy='48' r='7' fill='#a8a29e'/><path d='M52 82l18-22 12 14 9-10 17 18z' fill='#a8a29e'/></svg>"
const PLACEHOLDER_B64 = Buffer.from(PLACEHOLDER_SVG).toString('base64')

export class HtmlPdfError extends Error {
  constructor(public code: 'unavailable' | 'busy' | 'timeout' | 'pages' | 'too_large' | 'memory' | 'aborted' | 'browser' | 'html_too_large' | 'protocol', message: string) { super(message) }
}

// ---------------- finding the browser ----------------

const isExe = (p: string | undefined | null): p is string => { try { return !!p && fs.statSync(p).isFile() && (fs.accessSync(p, fs.constants.X_OK), true) } catch { return false } }

/** The newest chrome-headless-shell the promo video's HyperFrames CLI fetched (~/.cache/hyperframes/chrome). */
function hyperframesBrowser(home: string): string | null {
  const root = path.join(home, '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell')
  let builds: string[]
  try { builds = fs.readdirSync(root).sort().reverse() } catch { return null }
  for (const b of builds) {
    let inner: string[]
    try { inner = fs.readdirSync(path.join(root, b)) } catch { continue }
    for (const d of inner) {
      const p = path.join(root, b, d, 'chrome-headless-shell')
      if (isExe(p)) return p
    }
  }
  return null
}

/** The pinned headless browser the installers put on a Linux server (scripts/system/packages.json, packages.sh: root's,
 * one per machine; MYCEL_HTML_PDF_BROWSER names the same path). */
export const PINNED_BROWSER = '/opt/trina/chrome-headless-shell/current/chrome-headless-shell'

/**
 * The Chromium that prints HTML, or null. In this order: MYCEL_HTML_PDF_BROWSER (an admin's or a test's choice;
 * "none" turns it off), on Linux the pinned browser of the installers (PINNED_BROWSER: also while the variable is not set
 * yet, as after an update that restarted the server before its sync wrote the line), HYPERFRAMES_BROWSER_PATH (the promo
 * video's chrome-headless-shell, DECISIONS "V"), the one the HyperFrames CLI fetched on a development Mac, Debian's
 * chromium (the real binary, not the /usr/bin/chromium shell wrapper). Only one in a folder of its own that nobody else
 * can change (trustedBrowser). Read on every call: an install shows without a restart.
 */
export function findPdfBrowser(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = os.homedir(), pinned = PINNED_BROWSER): string | null {
  // the real path, the one trustedBrowser looked at: printIn runs exactly that file
  const ok = (p: string | undefined | null): string | null => (isExe(p) && trustedBrowser(p) ? fs.realpathSync(p) : null)
  const explicit = env.MYCEL_HTML_PDF_BROWSER
  if (explicit === 'none') return null
  if (explicit) return isExe(explicit) && trustedBrowser(explicit, undefined, rootOwnerUids(explicit, env)) ? fs.realpathSync(explicit) : null
  if (platform === 'linux') { const r = ok(pinned); if (r) return r }
  const hyper = ok(env.HYPERFRAMES_BROWSER_PATH) ?? ok(hyperframesBrowser(home))
  if (hyper) return hyper
  // Linux: Debian's packages, the real binaries (not the /usr/bin shell wrappers). Not Google Chrome on a Mac: it
  // needs a Unix socket of its own (ProcessSingleton) that the isolation's "no network" refuses, and it stops.
  const system = platform === 'linux' ? ['/usr/lib/chromium/chromium-headless-shell', '/usr/lib/chromium/headless_shell', '/usr/lib/chromium/chromium'] : []
  for (const p of system) { const r = ok(p); if (r) return r }
  return null
}

/** The folder whose files the browser may run as its helpers: a macOS app's bundle, else the binary's own folder. */
export function browserHome(bin: string): string {
  const real = fs.realpathSync(bin)
  const app = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(real)
  return app ? app[1]! : path.dirname(real)
}

/** Folders of many programs (and their direct parents): a browser there would let the macOS isolation exec all of
 * them (helpersIn). A browser's own folder is one level below these at least (/usr/lib/chromium, an .app bundle, a
 * download folder of its own). */
const SHARED_DIRS = new Set(['/', '/bin', '/sbin', '/usr', '/usr/bin', '/usr/sbin', '/usr/lib', '/usr/lib64', '/usr/libexec', '/usr/local',
  '/usr/local/bin', '/usr/local/sbin', '/usr/local/lib', '/usr/local/libexec', '/opt', '/opt/homebrew', '/opt/homebrew/bin', '/opt/homebrew/sbin',
  '/opt/homebrew/lib', '/opt/homebrew/libexec', '/opt/homebrew/opt', '/opt/homebrew/Cellar', '/private/tmp', '/tmp', '/var/tmp', '/Applications',
  '/usr/lib/x86_64-linux-gnu', '/usr/lib/aarch64-linux-gnu'])
/**
 * The uids that stand for root when checking `bin`: 0, and the kernel's overflow uid only in the free-roam demo's
 * per-instance bwrap (the demo gate's Linux host), a user namespace that does not map root, where every file of root shows as the
 * overflow uid. All of these must hold, else 0 only:
 * - MYCEL_SANDBOX_ROOT_UNMAPPED names an absolute folder (the operator's, e.g. /opt/trina-demo) that root owns on the
 *   host: the operator vouches for it, since another unmapped account's files would show as the same uid;
 * - `bin` is the explicit MYCEL_HTML_PDF_BROWSER (same real path), and that real path is inside the folder: never a
 *   browser of the fallback list (the pinned path, HyperFrames', Debian's);
 * - "/" itself is seen here as owned by the overflow uid.
 */
export function rootOwnerUids(bin: string, env: NodeJS.ProcessEnv = process.env, read: (p: string) => string = (p) => fs.readFileSync(p, 'utf8'),
  ownerOfRoot: () => number = () => fs.statSync('/').uid, real: (p: string) => string = (p) => fs.realpathSync(p)): number[] {
  const dir = env.MYCEL_SANDBOX_ROOT_UNMAPPED?.replace(/\/+$/, '')
  const explicit = env.MYCEL_HTML_PDF_BROWSER
  if (!dir || !path.isAbsolute(dir) || path.normalize(dir) !== dir || dir === '' || !explicit || explicit === 'none') return [0]
  try {
    const r = real(bin)
    if (r !== real(explicit) || !r.startsWith(dir + '/')) return [0]
    const overflow = Number(read('/proc/sys/kernel/overflowuid').trim())
    if (!Number.isInteger(overflow) || overflow <= 0) return [0]
    return ownerOfRoot() === overflow ? [0, overflow] : [0]
  } catch { return [0] }
}

/**
 * A browser the server may run: its binary and every folder from it up to the root (through its own folder,
 * browserHome: an app bundle's Contents/MacOS and Contents included) are owned by root or the server's account and
 * nobody else can write them, and its own folder is not a shared one such as /usr/bin. Anyone who could change those
 * files could run code as the server account inside the isolation, and the macOS profile lets the browser exec every
 * file of its folder.
 */
export function trustedBrowser(bin: string, uid = process.getuid?.() ?? -1, rootUids: readonly number[] = [0]): boolean {
  try {
    const real = fs.realpathSync(bin)
    const home = browserHome(real)
    if (SHARED_DIRS.has(home)) return false
    // a folder above the browser's own one may be writable by all when it is sticky (/tmp): nobody can rename what is
    // not theirs there; the browser's own folder and those inside it never
    const owned = (p: string, sticky = false) => {
      const st = fs.statSync(p)
      return (rootUids.includes(st.uid) || st.uid === uid) && (!(st.mode & 0o022) || (sticky && !!(st.mode & 0o1000)))
    }
    if (!owned(real)) return false
    const inside = (d: string) => d === home || d.startsWith(home + '/')
    for (let d = path.dirname(real); ; d = path.dirname(d)) {
      if (!owned(d, !inside(d))) return false
      if (d === path.dirname(d)) break
    }
    return true
  } catch { return false }
}

/** The fonts the server ships for Korean output, for the browser on Linux (fontconfig): a Linux bundle's fonts/ (Noto
 * Sans CJK and Pretendard, config.ts bundledFontDir) and the repository's Pretendard (a source checkout). A Mac's
 * browser uses the Mac's own fonts (Apple SD Gothic Neo for Hangul), as its typst PDFs do. */
export function serverFontDirs(): string[] {
  const dirs = [bundledFontDir(), path.join(REPO_ROOT, 'resources', 'fonts', 'pretendard')]
  return [...new Set(dirs.filter((d): d is string => { try { return !!d && fs.statSync(d).isDirectory() } catch { return false } }))]
}

/** Why HTML cannot be printed here (null: it can). */
export function htmlPdfUnavailable(env: NodeJS.ProcessEnv = process.env): string | null {
  if (!findPdfBrowser(env)) return 'no headless browser is installed on this server, so HTML cannot be printed to PDF here'
  // a browser without isolation would read what the server account can read: never, not even in development
  if (isolation() === 'none') return 'the converter isolation (bwrap) is missing on this server, so HTML is not printed to PDF here'
  // the browser runs without a sandbox of its own (the isolation is its sandbox): never as root. Only this repository's
  // container check of the Linux print (bwrap cannot make its network as a plain account in some VMs) runs it as root.
  if (process.getuid?.() === 0 && !(env.NODE_ENV === 'test' && env.MYCEL_HTML_PDF_TEST_AS_ROOT === '1')) return 'the server runs as root, and a browser is never run as root, so HTML is not printed to PDF here'
  // Linux production: one print must fit the server's memory (system/cgroups.ts printBudgetMiB)
  if (printCgroupState() === 'too_small') return `this server's memory is too small to print HTML to PDF (one print needs ${PRINT_ONE_MIB} MiB, a quarter of a server's memory)`
  return null
}

// ---------------- the queue ----------------

interface Waiter { user: string; grant: () => void; fail: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
const runningUsers = new Map<string, number>()
let running = 0
const waiting: Waiter[] = []

function pump() {
  const max = renderParallel()
  for (let i = 0; i < waiting.length && running < max; ) {
    const w = waiting[i]!
    if (runningUsers.has(w.user)) { i++; continue }
    waiting.splice(i, 1)
    clearTimeout(w.timer)
    running++
    runningUsers.set(w.user, 1)
    w.grant()
  }
}

/** How long a print or a conversion waits for the heavy-job budget (a video render or another conversion holds it) before
 * it tells the AI the server is busy: a usual render on a 2-core server ends well within it (3–7 minutes measured), a
 * slow one at its own limit (promo-video/render.ts renderTimeLimitMs, 9 minutes) does not keep a turn waiting that long. */
export const HEAVY_WAIT_MAX_MS = 6 * 60_000

/** A render slot for `user` (one per person, renderParallel() on the server) and then room in the server's heavy-job
 * budget (system/heavy-jobs.ts: on a box under 6 GiB, no MP4 render or other conversion beside it). Always in this
 * order, never the budget first (no wait cycle with another print). The caller must call the returned release. */
export async function renderSlot(user: string, signal?: AbortSignal, kind: 'print' | 'office' = 'print'): Promise<() => void> {
  const release = await printSlot(user, signal)
  try {
    const heavy = await heavyJobs.acquire(kind, { signal, maxWaitMs: HEAVY_WAIT_MAX_MS })
    return () => { heavy(); release() }
  } catch (e) {
    release()
    throw e instanceof HeavyJobError ? new HtmlPdfError(e.code, e.message) : e
  }
}
function printSlot(user: string, signal?: AbortSignal): Promise<() => void> {
  return new Promise((resolve, reject) => {
    let done = false
    const release = () => { if (done) return; done = true; running--; runningUsers.delete(user); pump() }
    if (running < renderParallel() && !runningUsers.has(user)) { running++; runningUsers.set(user, 1); resolve(release); return }
    // one waiting print per person: nobody fills the wait list for everyone else
    if (waiting.length >= QUEUE_MAX || waiting.some((w) => w.user === user)) { reject(new HtmlPdfError('busy', 'the server is printing other pages to PDF; try again in a minute')); return }
    const w: Waiter = {
      user,
      grant: () => { signal?.removeEventListener('abort', onAbort); resolve(release) },
      fail: (e) => { const i = waiting.indexOf(w); if (i >= 0) waiting.splice(i, 1); clearTimeout(w.timer); signal?.removeEventListener('abort', onAbort); reject(e) },
      timer: setTimeout(() => w.fail(new HtmlPdfError('busy', 'the server is printing other pages to PDF; try again in a minute')), WAIT_MAX_MS),
    }
    const onAbort = () => w.fail(new HtmlPdfError('aborted', 'stopped'))
    if (signal?.aborted) { clearTimeout(w.timer); reject(new HtmlPdfError('aborted', 'stopped')); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    waiting.push(w)
  })
}
/** A render slot now or null (never waits): for a web page drawn for its text (tools/page-render.ts), which shares the
 * prints' limit and cgroup and is skipped when the server is busy. It never goes before a print that waits. Each call
 * counts as its own person (`key` unique per draw). */
export function tryRenderSlot(key: string): (() => void) | null {
  if (running >= renderParallel() || waiting.length || runningUsers.has(key)) return null
  // the heavy-job budget too (a video render or a conversion runs: skipped like a busy print queue)
  const heavy = heavyJobs.tryAcquire('print')
  if (!heavy) return null
  running++
  runningUsers.set(key, 1)
  let done = false
  return () => { if (done) return; done = true; heavy(); running--; runningUsers.delete(key); pump() }
}
/** tests: the queue's state */
export const _queueForTest = () => ({ running, waiting: waiting.length })

// ---------------- the DevTools protocol over the browser's pipes ----------------

/**
 * The DevTools protocol, each message ending with a NUL byte. The browser reads it on its fd 3 and writes on its fd 4;
 * a shell in front of it maps those to its stdin and stdout (browserCommand), which the server writes and reads.
 * Not node:child_process's extra pipes: under Bun 1.3 (the bundled runtime) each of those descriptors has two owners
 * (the subprocess, which closes it when the child exits, and a socket over it, which closes it again when collected), so
 * a later print whose pipe had taken the number lost it and its browser quit.
 */
export class Cdp {
  private next = 1
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private listeners = new Map<string, ((params: any, sessionId?: string) => void)[]>()
  private chunks: Buffer[] = []
  private size = 0
  closed: Error | null = null
  /** called when the protocol breaks (a message over `maxMessage`): the render fails at once */
  onFatal: (e: HtmlPdfError) => void = () => {}
  /** called when a message cannot be written (the browser has gone, or is going): the render waits for its exit and
   * reports that. Unset, the protocol closes at once with "the browser closed" */
  onWriteFailed: (() => void) | null = null
  /** `write` sends one message and gives the moment it has left the server (the pipe took it); `maxMessage`: the
   * largest message taken; a larger one closes the protocol with `tooLarge()` and nothing more is kept */
  constructor(private w: (s: string) => Promise<unknown>, private maxMessage: number, private tooLarge: () => HtmlPdfError) {}
  /** the moment the last message written has left the server */
  flushed: Promise<unknown> = Promise.resolve()
  read(b: Buffer) {
    if (this.closed) return
    let start = 0
    for (let i = b.indexOf(0); i >= 0; i = b.indexOf(0, start)) {
      this.chunks.push(b.subarray(start, i))
      const msg = Buffer.concat(this.chunks).toString('utf8')
      this.chunks = []
      this.size = 0
      start = i + 1
      this.dispatch(msg)
    }
    if (start < b.length) {
      this.chunks.push(b.subarray(start))
      this.size += b.length - start
      if (this.size > this.maxMessage) { this.chunks = []; this.size = 0; const e = this.tooLarge(); this.close(e); this.onFatal(e) }
    }
  }
  private dispatch(msg: string) {
    let m: { id?: number; method?: string; params?: unknown; sessionId?: string; result?: unknown; error?: { message?: string } }
    try { m = JSON.parse(msg) } catch { return }
    if (typeof m.id === 'number') {
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      if (m.error) p.reject(new HtmlPdfError('browser', String(m.error.message ?? 'protocol error')))
      else p.resolve(m.result)
    } else if (m.method) for (const f of this.listeners.get(m.method) ?? []) f(m.params, m.sessionId)
  }
  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    if (this.closed) return Promise.reject(this.closed)
    const id = this.next++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.flushed = this.w(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0').catch(() => {
        if (this.onWriteFailed) this.onWriteFailed()
        else this.close(new HtmlPdfError('browser', 'the browser closed'))
      })
    })
  }
  on(method: string, f: (params: any, sessionId?: string) => void) { this.listeners.set(method, [...(this.listeners.get(method) ?? []), f]) }
  close(e: Error) {
    if (this.closed) return
    this.closed = e
    for (const p of this.pending.values()) p.reject(e)
    this.pending.clear()
  }
}

// ---------------- one render ----------------

export interface HtmlPdfRequest {
  browser: string
  html: Buffer
  /** the page's team path (actual names), e.g. "sales/견적서.html": relative references resolve against its folder */
  page: string
  /** A team file the page refers to (its team path, decoded and normalized), or null when it may not be used: the
   * caller's authorize path for the person, plus its own rules. Only called for image, stylesheet and font paths. */
  asset: (teamPath: string, maxBytes: number) => Buffer | null | Promise<Buffer | null>
  /** font folders the browser may use besides the system's (Linux: given to fontconfig; read-only in the isolation) */
  fonts?: string[]
  /** where the work folder is made (the server's data folder) */
  workBase: string
  signal?: AbortSignal
  limits?: Partial<HtmlPdfLimits>
  /** A page the server drew itself from checked content (an artifact's print renderer, artifacts/export.ts), never a
   * team file:
   * - `scripts`: the renderer's own script files by name (`paged.js`), served only at ORIGIN/_print/<name>; the page's
   *   CSP then allows exactly those addresses, and scripts run for this print only. Content cannot add one: the page's
   *   markup is the server's, every string in it escaped.
   * - `ready`: a selector that matches once the page has laid itself out (Paged.js: `html[data-paged="done"]`). The
   *   print waits for it, looked up through the DevTools DOM (no script of ours in the page), at most `timeoutMs`
   *   (default 30 s), then fails with 'timeout'. */
  trusted?: { scripts?: Record<string, Uint8Array>; ready?: { selector: string; timeoutMs?: number } }
}
/** Where a trusted page's own scripts are served (HtmlPdfRequest.trusted.scripts). */
export const PRINT_SCRIPTS_PATH = '_print/'
const PRINT_SCRIPT_NAME = /^[a-z0-9][a-z0-9._-]{0,63}\.js$/
/** The CSP of a trusted page with scripts: PAGE_CSP with script-src only the named files. */
export function trustedPageCsp(names: readonly string[]): string {
  const src = names.filter((n) => PRINT_SCRIPT_NAME.test(n)).map((n) => `${ORIGIN}/${PRINT_SCRIPTS_PATH}${n}`)
  return PAGE_CSP.replace("script-src 'none'", src.length ? `script-src ${src.join(' ')}` : "script-src 'none'")
}
export interface HtmlPdfResult {
  pdf: Buffer
  pages: number
  /** team paths the page used */
  assets: string[]
  /** addresses that were not loaded (web addresses, files the person cannot read, other kinds of files), at most 20 */
  blocked: string[]
  blockedCount: number
  /** the page has <script> or on…= handlers; they did not run */
  scripts: boolean
  ms: number
  /** Linux production: the print leaf's peak memory and tasks (system/cgroups.ts printLeafPeak) */
  usage?: { memoryMiB?: number; pids?: number }
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/')
/** The team path a URL of ORIGIN names (decoded, normalized by the URL parser), or null. */
export function teamPathOf(url: string): string | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  if (u.origin !== ORIGIN || u.username || u.password) return null
  const segs: string[] = []
  for (const s of u.pathname.split('/')) {
    if (!s) continue
    let d: string
    try { d = decodeURIComponent(s) } catch { return null }
    if (d === '.' || d === '..' || d.includes('/') || d.includes('\\') || /[\u0000-\u001f]/.test(d)) return null
    segs.push(d)
  }
  return segs.length ? segs.join('/') : null
}

/** Does the HTML name its own charset (a BOM, or <meta charset> / http-equiv in its first 1024 bytes)? */
function namesCharset(html: Buffer): boolean {
  if ((html[0] === 0xef && html[1] === 0xbb && html[2] === 0xbf) || (html[0] === 0xfe && html[1] === 0xff) || (html[0] === 0xff && html[1] === 0xfe)) return true
  return /<meta[^>]+charset\s*=/i.test(html.subarray(0, 1024).toString('latin1'))
}
const hasScripts = (html: Buffer) => /<script\b|<[a-z][^>]*\son[a-z]+\s*=/i.test(html.toString('latin1'))

/**
 * Pages in a PDF Chromium wrote (Skia: a classic cross-reference table, the page tree's dictionaries uncompressed),
 * read the way a reader does: the last `startxref` → the table → the trailer's /Root → the catalog's /Pages → its /Count.
 * Never by searching the text: the page's own title is written into the file and could say "/Type /Pages /Count 150".
 * 0 when the file does not read that way.
 */
export function pdfPageCount(pdf: Buffer): number {
  const s = pdf.toString('latin1')
  const sx = s.lastIndexOf('startxref')
  if (sx < 0) return 0
  const xref = Number(/^\s*(\d+)/.exec(s.slice(sx + 9, sx + 40))?.[1] ?? NaN)
  if (!Number.isInteger(xref) || !s.startsWith('xref', xref)) return 0
  // the table: subsections "first count" then count lines "offset generation n|f"
  const offsets = new Map<number, number>()
  const lines = /^xref\s*\n([\s\S]*?)trailer/.exec(s.slice(xref, sx))
  if (!lines) return 0
  const rows = lines[1]!.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  for (let i = 0; i < rows.length;) {
    const head = /^(\d+)\s+(\d+)$/.exec(rows[i]!)
    if (!head) return 0
    const first = Number(head[1]), count = Number(head[2])
    for (let k = 0; k < count; k++) {
      const row = /^(\d{10})\s+(\d{5})\s+([nf])$/.exec(rows[i + 1 + k] ?? '')
      if (!row) return 0
      if (row[3] === 'n') offsets.set(first + k, Number(row[1]))
    }
    i += 1 + count
  }
  const trailer = s.slice(s.indexOf('trailer', xref), sx)
  const obj = (n: number): string | null => {
    const at = offsets.get(n)
    if (at === undefined || !new RegExp(`^${n}\\s+\\d+\\s+obj\\b`).test(s.slice(at, at + 32))) return null
    const end = s.indexOf('endobj', at)
    return end < 0 ? null : s.slice(at, end)
  }
  // the page's own text (its language, its title) is in strings: never read as keys
  const keys = (o: string) => o.replace(/\((?:\\[\s\S]|[^\\)])*\)/g, '()').replace(/<[0-9A-Fa-f\s]*>/g, '<>')
  const root = /\/Root\s+(\d+)\s+\d+\s+R/.exec(keys(trailer))
  const catalog = root ? obj(Number(root[1])) : null
  const pagesRef = catalog ? /\/Pages\s+(\d+)\s+\d+\s+R/.exec(keys(catalog)) : null
  const pages = pagesRef ? obj(Number(pagesRef[1])) : null
  // the root of the page tree: a /Pages node without a /Parent
  if (!pages || !/\/Type\s*\/Pages\b/.test(keys(pages)) || /\/Parent\b/.test(keys(pages))) return 0
  const count = /\/Count\s+(\d+)/.exec(keys(pages))
  return count ? Number(count[1]) : 0
}

/** fontconfig for the browser on Linux: the system's settings plus the server's own font folders. */
function fontsConf(work: string, dirs: string[]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return ['<?xml version="1.0"?>', '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">', '<fontconfig>',
    '  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>',
    ...dirs.map((d) => `  <dir>${esc(d)}</dir>`),
    `  <cachedir>${esc(path.join(work, 'fc-cache'))}</cachedir>`, '</fontconfig>', ''].join('\n')
}

/** The browser's command line: headless, no sandbox of its own (the isolation is the sandbox; it cannot make namespaces
 * inside bwrap), nothing in the background, a host resolver that resolves nothing, JavaScript off (on only for a web page
 * read for its text, whose every request the server answers: tools/page-render.ts), the DevTools pipes. */
export function browserArgs(work: string, o: { scripts?: boolean } = {}): string[] {
  return [
    '--headless', '--remote-debugging-pipe', '--no-sandbox', '--no-zygote', '--disable-gpu', '--disable-dev-shm-usage',
    `--user-data-dir=${path.join(work, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps',
    '--disable-domain-reliability', '--disable-client-side-phishing-detection', '--disable-breakpad', '--disable-crash-reporter',
    '--no-proxy-server', '--dns-prefetch-disable', '--host-resolver-rules=MAP * ~NOTFOUND', '--mute-audio', '--hide-scrollbars',
    '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process,Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,DialMediaRouteProvider',
    ...(o.scripts ? [] : ['--blink-settings=scriptEnabled=false']), '--metrics-recording-only', '--password-store=basic', '--use-mock-keychain',
    'about:blank',
  ]
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const short = (url: string) => (url.length > 200 ? url.slice(0, 200) + '…' : url)
/** Only this repository's container check of the Linux print runs it as root (see htmlPdfUnavailable). */
const rootRefused = () => process.getuid?.() === 0 && !(process.env.NODE_ENV === 'test' && process.env.MYCEL_HTML_PDF_TEST_AS_ROOT === '1')

/** Print one HTML page to PDF (see the top of this file). Throws HtmlPdfError. */
export async function renderHtmlPdf(req: HtmlPdfRequest): Promise<HtmlPdfResult> {
  const L = { ...HTML_PDF_LIMITS, ...req.limits }
  if (req.html.length > L.maxHtmlBytes) throw new HtmlPdfError('html_too_large', `the HTML file is larger than ${L.maxHtmlBytes / 1024 / 1024} MB`)
  if (req.signal?.aborted) throw new HtmlPdfError('aborted', 'stopped')
  if (rootRefused()) throw new HtmlPdfError('unavailable', 'a browser is never run as root')
  const work = makeWorkDir(path.join(req.workBase, 'work'))
  try { return await printIn(work, req, L) } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

async function printIn(work: string, req: HtmlPdfRequest, L: HtmlPdfLimits): Promise<HtmlPdfResult> {
  const started = Date.now()
  // The largest message the browser may send: its events carry the page's own addresses, a data: picture inside the
  // page included (a 10 MB page can make a 10 MB event), so twice the page limit and room to spare, and never less
  // than one read of the PDF stream (1 MiB in base64) needs.
  const maxMessage = Math.max(8 * 1024 * 1024, 2 * L.maxHtmlBytes + 4 * 1024 * 1024)
  const { value, usage } = await runBrowser(work, {
    browser: req.browser, fonts: req.fonts, signal: req.signal, limits: L, maxMessage, scripts: trustedScripts(req).length > 0, noIsolationTestPrint: noIsolationTestPrint(),
    tooLarge: () => new HtmlPdfError('protocol', `the browser sent a message larger than ${Math.round(maxMessage / 1024 / 1024)} MB; the page is too large to print`),
    timeoutText: `printing took longer than ${Math.round(L.timeoutMs / 1000)} s`, memoryText: 'the page needs too much memory to print',
  }, (c, race) => printPage(c, race, req, L, started))
  if (usage) value.usage = usage
  return value
}

/** How runBrowser starts the browser and when it stops it. */
export interface BrowserRun {
  browser: string
  fonts?: string[]
  signal?: AbortSignal
  limits: Pick<HtmlPdfLimits, 'timeoutMs' | 'maxRssMiB' | 'maxWorkBytes'>
  /** the largest protocol message taken (Cdp), and the error past it */
  maxMessage: number
  tooLarge: () => HtmlPdfError
  /** JavaScript on (browserArgs): only for a web page read for its text (tools/page-render.ts), never for a print */
  scripts: boolean
  timeoutText: string
  memoryText: string
  /** printIn only, from its test hatch (noIsolationTestPrint()): a print may run without the isolation. Ignored when
   * `scripts` is on. */
  noIsolationTestPrint?: boolean
}

/** html-pdf.test.ts's check of the interception alone: a test process that says so prints without the isolation. Read
 * by printIn only, never by the shared runBrowser, so a JavaScript-on page render cannot reach it. */
const noIsolationTestPrint = () => process.env.NODE_ENV === 'test' && process.env.MYCEL_HTML_PDF_TEST_NO_ISOLATION === '1'
export type BrowserUsage = { memoryMiB?: number; pids?: number }

/**
 * The locked-down headless browser of the top of this file, for `body` to drive over the DevTools protocol: in the
 * converters' isolation (no network, an empty work folder), in a cgroup leaf of its own in Linux production, with the
 * time, memory and disk limits, and killed with every process it started when `body` ends, fails or is stopped. `race`
 * ends with the run's failure (time, memory, abort). Throws HtmlPdfError.
 */
export async function runBrowser<T>(work: string, o: BrowserRun, body: (cdp: Cdp, race: <X>(x: Promise<X>) => Promise<X>) => Promise<T>): Promise<{ value: T; usage?: BrowserUsage }> {
  const L = o.limits
  // never without the isolation (it is the browser's sandbox and its "no network") and never as root, whoever called
  // with whichever browser
  // (only a print, JavaScript off, may run without it: html-pdf.test.ts's check of the interception alone, printIn's
  // test hatch; a JavaScript-on browser never)
  if (isolation() === 'none' && !(o.noIsolationTestPrint === true && !o.scripts)) throw new HtmlPdfError('unavailable', 'the converter isolation is missing on this server, so no browser runs here')
  if (rootRefused()) throw new HtmlPdfError('unavailable', 'a browser is never run as root')
  // the file trustedBrowser looks at is the file that runs: resolved once, checked, and run by that path
  let browser: string
  try { browser = fs.realpathSync(o.browser) } catch { throw new HtmlPdfError('unavailable', 'the browser is not installed') }
  if (!trustedBrowser(browser, undefined, rootOwnerUids(browser))) throw new HtmlPdfError('unavailable', 'the browser is not in a folder only root or the server can change')
  const fonts = (o.fonts ?? []).filter((d) => { try { return fs.statSync(d).isDirectory() } catch { return false } })
  const home = browserHome(browser)
  // Chromium on macOS keeps its temporary files in the user's temp folder, which the isolation hides, unless
  // MAC_CHROMIUM_TMPDIR names another one (base/files/file_util_apple.mm)
  const env: Record<string, string> = process.platform === 'darwin' ? { MAC_CHROMIUM_TMPDIR: work } : {}
  if (process.platform === 'linux') {
    fs.writeFileSync(path.join(work, 'fonts.conf'), fontsConf(work, fonts), { mode: 0o600 })
    env.FONTCONFIG_FILE = path.join(work, 'fonts.conf')
  }
  // /bin/sh in front of the browser maps its stdin and stdout to the DevTools pipes (fd 3 and 4; see Cdp) and then
  // becomes the browser (exec); macOS's /bin/sh starts the shell /private/var/select/sh names, so that one may run too
  const shell = '/bin/sh'
  const execAlso = process.platform === 'darwin' ? (() => { try { return [fs.realpathSync('/private/var/select/sh')] } catch { return [] } })() : []
  // Linux production: a cgroup leaf of its own (system/cgroups.ts S/print), never the converters'
  let leaf: string | null
  try { leaf = makePrintLeaf() } catch (e) { throw new HtmlPdfError('unavailable', `the print's cgroup could not be made (${(e as Error).message})`) }
  let p: Bun.Subprocess<'pipe', 'pipe', 'pipe'> | null = null
  let failure: HtmlPdfError | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let watch: ReturnType<typeof setInterval> | undefined
  let onAbort: (() => void) | undefined
  let cdp: Cdp | undefined
  let result: { value: T; usage?: BrowserUsage } | undefined
  try {
    const { argv, env: fullEnv } = isolatedCommand({
      cmd: shell, args: ['-c', BROWSER_SHELL, browser, ...browserArgs(work, { scripts: o.scripts })], workDir: work, readPaths: [home, ...fonts], helpersIn: home, execAlso,
      browserProfile: true, ...(leaf ? { cgroupLeaf: { dir: leaf, oomScoreAdj: PRINT_OOM_SCORE_ADJ } } : {}), env, timeoutMs: L.timeoutMs, background: false, cpuThreads: 2,
    })
    // its own process group: the time limit, an abort and the end of the render kill it with every helper it started
    const proc = p = Bun.spawn(argv, { cwd: work, env: fullEnv, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', detached: true })
    const sink = proc.stdin
    // one message out; the promise is the moment the pipe has taken it (the next large one waits for it, printPage)
    const write = async (s: string) => { sink.write(s); await sink.flush() }
    const c = cdp = new Cdp(write, o.maxMessage, o.tooLarge)
    let stderr = ''
    let finish!: () => void
    const failed = new Promise<never>((_, reject) => { finish = () => reject(failure) })
    failed.catch(() => {})
    const fail = (e: HtmlPdfError) => { if (!failure) { failure = e; c.close(e); finish() } }
    c.onFatal = fail
    // a pipe ended (its output) or broke (a write to it failed): the exit, with its code and stderr (the error worth
    // telling), usually follows at once, so wait for it before failing with less. A write fails first when the browser
    // exits before reading; closing at once lost the exit's message
    const gone = async () => {
      await Promise.race([proc.exited, wait(1000)])
      if (proc.exitCode === null && proc.signalCode === null) fail(new HtmlPdfError('browser', 'the browser closed its pipe'))
    }
    c.onWriteFailed = () => { void gone() }
    void (async () => {
      try { for await (const ch of proc.stdout) c.read(Buffer.from(ch)) } catch { /* ended */ }
      await gone()
    })()
    void (async () => {
      const dec = new TextDecoder()
      try { for await (const ch of proc.stderr) if (stderr.length < 16 * 1024) stderr += dec.decode(ch, { stream: true }) } catch { /* ended */ }
    })()
    void proc.exited.then((code) => fail(new HtmlPdfError('browser', `the browser stopped (${code ?? proc.signalCode}): ${stderr.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`)))
    timer = setTimeout(() => fail(new HtmlPdfError('timeout', o.timeoutText)), L.timeoutMs)
    // memory of the browser's processes, and the work folder (Chromium writes its profile and temporary files there;
    // macOS has no file size limit for it)
    watch = setInterval(() => {
      if (proc.pid) void treeRssKiB(proc.pid).then((kib) => { if (kib > L.maxRssMiB * 1024) fail(new HtmlPdfError('memory', o.memoryText)) })
      if (dirBytes(work) > L.maxWorkBytes) fail(new HtmlPdfError('too_large', 'the print needs too much disk space'))
    }, 250)
    onAbort = () => fail(new HtmlPdfError('aborted', 'stopped'))
    o.signal?.addEventListener('abort', onAbort, { once: true })
    const race = <X>(x: Promise<X>) => Promise.race([x, failed])
    result = { value: await body(c, race) }
    return result
  } catch (e) {
    if (failure) throw failure
    if (e instanceof HtmlPdfError) throw e
    throw new HtmlPdfError('browser', e instanceof Error ? e.message : String(e))
  } finally {
    clearTimeout(timer)
    clearInterval(watch)
    if (onAbort) o.signal?.removeEventListener('abort', onAbort)
    if (!failure) failure = new HtmlPdfError('aborted', 'done')
    cdp?.close(failure)
    if (p) {
      try { void p.stdin.end() } catch { /* closed */ }
      // the whole process group, whether its first process is still there or not: a helper that outlived it (and still
      // holds the pipes) goes too; then anything under the first process that left the group
      try { process.kill(-p.pid, 'SIGKILL') } catch { /* no such group any more */ }
      if (p.exitCode === null && p.signalCode === null) killTree(p.pid)
      await Promise.race([p.exited, wait(3000)])
    }
    // Linux production: every process left in the leaf (one that left the group too), and the leaf
    if (leaf) {
      if (result) result.usage = printLeafPeak(leaf)
      await killPrintLeaf(leaf)
    }
  }
}

/** The shell line in front of the browser: its stdin becomes fd 3 and its stdout fd 4 (the DevTools pipes), stdin and
 * stdout themselves /dev/null, then the shell becomes the browser ("$0" "$@"). */
export const BROWSER_SHELL = 'exec "$0" "$@" 3<&0 4>&1 0</dev/null 1>/dev/null'

/** The page through the browser and back as a PDF; `race` ends with the render's failure (time, memory, abort). */
/** the trusted page's script names that may be served (HtmlPdfRequest.trusted.scripts) */
const trustedScripts = (req: HtmlPdfRequest) => Object.keys(req.trusted?.scripts ?? {}).filter((n) => PRINT_SCRIPT_NAME.test(n))

async function printPage(cdp: Cdp, race: <T>(x: Promise<T>) => Promise<T>, req: HtmlPdfRequest, L: HtmlPdfLimits, started: number): Promise<HtmlPdfResult> {
  const pageUrl = `${ORIGIN}/${encodePath(req.page)}`
  const scriptNames = trustedScripts(req)
  const pageCsp = scriptNames.length ? trustedPageCsp(scriptNames) : PAGE_CSP
  /** each team file once (base64), whatever address it was asked by */
  const assets = new Map<string, { b64: string; mime: string } | null>()
  const loading = new Map<string, Promise<{ b64: string; mime: string } | null>>()
  const blocked = new Set<string>()
  let assetBytes = 0
  /** bytes handed to the browser, every repeat counted, and requests answered: a page that asks for one picture under
   * many addresses (?1, ?2 …) must not make the server send it without end */
  let sent = 0, requests = 0
  let pageServed = false
  const block = (url: string) => { if (blocked.size < 1000) blocked.add(short(url)) }
  const html = req.html
  const charset = namesCharset(html)
  // requests the page's CSP (or Chromium itself: file: from a web page) stopped before they reached the interception
  const urls = new Map<string, string>()
  const stoppedEarly = new Set<string>()
  cdp.on('Network.requestWillBeSent', (e: { requestId: string; request: { url: string } }) => { if (urls.size < 2_000) urls.set(e.requestId, short(e.request.url)) })
  cdp.on('Network.loadingFailed', (e: { blockedReason?: string; requestId: string }) => { if (e.blockedReason && e.blockedReason !== 'inspector' && stoppedEarly.size < 2_000) stoppedEarly.add(e.requestId) })
  // the navigation's own lifecycle (an event of the blank page before it does not count)
  const life = new Map<string, Set<string>>()
  cdp.on('Page.lifecycleEvent', (e: { name: string; loaderId: string }) => { const s = life.get(e.loaderId) ?? new Set(); s.add(e.name); life.set(e.loaderId, s) })
  const { targetId } = await race(cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' }))
  const { sessionId } = await race(cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true }))
  const s = (method: string, params: Record<string, unknown> = {}) => race(cdp.send(method, params, sessionId))
  // The answers go out one at a time: each waits until the pipe has taken the one before (Chromium asks for every
  // picture at once, and a dozen large photos written together would sit in the server's memory). The byte and request
  // budgets bound the total; the server holds about one answer at a time.
  let outgoing: Promise<unknown> = Promise.resolve()
  /** `f` writes its message at once (Cdp.send) and resolves with the browser's answer later: the next one waits until
   * the pipe has taken the message before it (Cdp.flushed), not for the answer */
  const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
    const written = outgoing.then(() => race(cdp.flushed)).then(() => ({ answer: f() }))
    outgoing = written.catch(() => {})
    return written.then((w) => w.answer)
  }
  // every request of the page, answered here
  cdp.on('Fetch.requestPaused', (e: { requestId: string; request: { url: string; method: string }; resourceType: string }, sid) => {
    const fulfill = (mime: string, b64: string, size: number, extra: { name: string; value: string }[] = []) => {
      sent += size
      return inTurn(() => cdp.send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: mime }, { name: 'X-Content-Type-Options', value: 'nosniff' }, ...extra], body: b64 }, sid))
    }
    const answer = async (): Promise<unknown> => {
      const url = e.request.url
      // a picture: the grey placeholder; another page in a frame or the window: aborted, so the frame stays empty and
      // the page stays (no error page is printed); anything else: blocked
      const refuse = () => {
        block(url)
        if (e.resourceType === 'Image' && requests <= L.maxRequests) return fulfill('image/svg+xml', PLACEHOLDER_B64, PLACEHOLDER_SVG.length)
        return cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: e.resourceType === 'Document' ? 'Aborted' : 'BlockedByClient' }, sid)
      }
      // a trusted page's own script (HtmlPdfRequest.trusted.scripts), only as a script and only by its exact address
      if (url.startsWith(`${ORIGIN}/${PRINT_SCRIPTS_PATH}`)) {
        const name = url.slice(`${ORIGIN}/${PRINT_SCRIPTS_PATH}`.length)
        const body = scriptNames.includes(name) ? req.trusted!.scripts![name] : undefined
        if (!body || e.resourceType !== 'Script' || e.request.method !== 'GET' || ++requests > L.maxRequests) return refuse()
        return fulfill('text/javascript; charset=utf-8', Buffer.from(body).toString('base64'), body.length, [{ name: 'Cache-Control', value: 'no-store' }])
      }
      const team = teamPathOf(url)
      // Chromium asks for /favicon.ico by itself: no reference of the page, not counted or reported
      if (e.resourceType === 'Other' && team === 'favicon.ico') return cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' }, sid)
      if (++requests > L.maxRequests) return refuse()
      if (e.request.method !== 'GET') return refuse()
      if (team === null) return refuse()
      if (team === req.page) {
        // once: a meta refresh to itself or a frame of itself gets nothing (no reload loop, no page in a page)
        if (pageServed) return refuse()
        pageServed = true
        return fulfill(charset ? 'text/html' : 'text/html; charset=utf-8', html.toString('base64'), html.length, [{ name: 'Content-Security-Policy', value: pageCsp }, { name: 'Cache-Control', value: 'no-store' }])
      }
      // a team file only as a picture, a stylesheet or a font (never in a frame)
      const mime = assetMime(team)
      if (!mime || !['Image', 'Stylesheet', 'Font'].includes(e.resourceType)) return refuse()
      let a = assets.get(team)
      if (a === undefined) {
        // one read per file, also when the page asks for it twice at once (asset() may answer later: a chat place's file,
        // tools/make-file.ts printPlaceHtml): the second request waits for the first one's read
        let p = loading.get(team)
        if (!p) {
          const room = assets.size + loading.size < L.maxAssets
          p = (async () => {
            if (!room) return null
            let bytes: Buffer | null = null
            try { bytes = await req.asset(team, L.maxAssetBytes) } catch { bytes = null }
            if (bytes && bytes.length <= L.maxAssetBytes && assetBytes + bytes.length <= L.maxAssetsBytes) { assetBytes += bytes.length; return { b64: bytes.toString('base64'), mime } }
            return null
          })()
          loading.set(team, p)
          a = await p
          assets.set(team, a)
          loading.delete(team)
        } else a = await p
      }
      if (!a || sent + a.b64.length * 0.75 > L.maxSentBytes) return refuse()
      return fulfill(a.mime, a.b64, Math.round(a.b64.length * 0.75))
    }
    answer().catch(() => {})
  })
  await race(cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {}))
  await s('Page.enable')
  await s('Page.setLifecycleEventsEnabled', { enabled: true })
  // only to hear what the CSP stopped: no copies of the page's files kept for the protocol
  await s('Network.enable', { maxTotalBufferSize: 64 * 1024, maxResourceBufferSize: 16 * 1024 })
  await s('Emulation.setScriptExecutionDisabled', { value: scriptNames.length === 0 })
  // laid out for print from the start, so the fonts and pictures print media needs are loaded before printing
  await s('Emulation.setEmulatedMedia', { media: 'print' })
  await s('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
  const nav = await s('Page.navigate', { url: pageUrl }) as { errorText?: string; loaderId?: string }
  if (nav.errorText || !nav.loaderId) throw new HtmlPdfError('browser', `the page did not open (${nav.errorText ?? 'no document'})`)
  const has = (name: string) => life.get(nav.loaderId!)?.has(name) ?? false
  // the page and what it loads (fonts, pictures); then a quiet moment for late fonts, at most 5 s
  while (!has('load')) await race(wait(25))
  const idleBy = Date.now() + 5_000
  while (!has('networkIdle') && Date.now() < idleBy) await race(wait(25))
  // a trusted page that lays itself out (Paged.js): its "done" mark, looked up through the DOM domain
  if (req.trusted?.ready) {
    const by = Date.now() + (req.trusted.ready.timeoutMs ?? 30_000)
    for (;;) {
      const doc = await s('DOM.getDocument', { depth: 0 }) as { root: { nodeId: number } }
      const hit = await s('DOM.querySelector', { nodeId: doc.root.nodeId, selector: req.trusted.ready.selector }).catch(() => ({ nodeId: 0 })) as { nodeId: number }
      if (hit.nodeId) break
      if (Date.now() > by) throw new HtmlPdfError('timeout', 'the page did not finish laying itself out')
      await race(wait(50))
    }
  }
  for (const id of stoppedEarly) { const u = urls.get(id); if (u) block(u) }
  // the PDF as a stream (a temporary file in the work folder, whose size the watch above bounds), read 1 MiB at a time
  // and refused past its size limit: never the whole PDF in one message
  const r = await s('Page.printToPDF', {
    printBackground: true, preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69, displayHeaderFooter: false,
    pageRanges: `1-${L.maxPages + 1}`, transferMode: 'ReturnAsStream',
  }) as { stream: string }
  const parts: Buffer[] = []
  let total = 0
  for (;;) {
    const c = await s('IO.read', { handle: r.stream, size: 1024 * 1024 }) as { data: string; eof: boolean; base64Encoded?: boolean }
    const b = Buffer.from(c.data, c.base64Encoded ? 'base64' : 'latin1')
    total += b.length
    if (total > L.maxPdfBytes) throw new HtmlPdfError('too_large', `the PDF would be larger than ${Math.round(L.maxPdfBytes / 1024 / 1024)} MB`)
    parts.push(b)
    if (c.eof) break
  }
  await s('IO.close', { handle: r.stream }).catch(() => {})
  const pdf = Buffer.concat(parts)
  const pages = pdfPageCount(pdf)
  if (pages > L.maxPages) throw new HtmlPdfError('pages', `the page prints to more than ${L.maxPages} PDF pages`)
  if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-')) || pages < 1) throw new HtmlPdfError('browser', 'the browser did not produce a PDF')
  // the browser turned the page's <a href> into link annotations: any that leaves the file for other than the web or
  // mail (file:, a share, javascript:, ms-msdt:, a relative path) is made inert before the PDF is saved (TC-4949)
  let safe: Buffer = pdf
  try { const s = await sanitizePdfLinks(pdf); safe = Buffer.from(s.bytes) } catch (e) { throw new HtmlPdfError('browser', `the PDF's links could not be checked (${String((e as Error).message).slice(0, 80)})`) }
  return {
    pdf: safe, pages, assets: [...assets.entries()].filter(([, a]) => a).map(([p]) => p),
    blocked: [...blocked].slice(0, 20), blockedCount: blocked.size, scripts: hasScripts(html), ms: Date.now() - started,
  }
}

