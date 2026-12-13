// Static serving of the built web app for route module "web" (component D), kept free of server context imports so
// the web client's mock server (web/test/mock) serves the build with exactly the same headers.
import fs from 'node:fs'
import path from 'node:path'
import { APP_DOWNLOADS, PRODUCT, TEAM_ICON_PATH, type TeamIconFile } from '@mycel/shared'
import { joinPagePath, smartAppBanner } from '@mycel/shared/app-links'
import { PHONE_CHECK_ORIGIN } from '@mycel/shared/service-hosts'
import { compareVersions } from '../system/compare-versions'

export const WEB_DEV_URL = 'http://localhost:19140'

const HOST_RE = /^[A-Za-z0-9.\-:[\]]+$/
/** The request's Host when it is a plain host[:port] (never a header value that could add directives). */
export const cleanHost = (host: string | null | undefined): string | null => (host && HOST_RE.test(host) ? host : null)

/**
 * CSP of the app shell (tab 5 "부모 앱 CSP"). No inline scripts, no data:/blob: scripts and no eval: answers, file
 * names and Office previews are drawn into this page, and this policy is the backstop against XSS there. Artifact and
 * HTML / SVG preview frames are not srcdoc documents (those would inherit this policy and need it loosened): they load
 * /sandbox/frame, which has its own policy (frameCsp). 'wasm-unsafe-eval' lets the page compile WebAssembly (sha256 of
 * large uploads), not JavaScript. frame-src 'self': a frame may not navigate to another site inside the app; the one
 * other is the hosting service's phone-check page (PHONE_CHECK_ORIGIN: the admin step-up's text message, which Google
 * sends and checks there; its reCAPTCHA frames sit inside that frame, so they need nothing here).
 */
// only the phone-check page itself (a path source), not the whole account host
const PHONE_CHECK_FRAMES = PHONE_CHECK_ORIGIN ? ` ${PHONE_CHECK_ORIGIN}/phone-check` : ''

export function appCsp(host: string | null): string {
  const h = cleanHost(host)
  const ws = h ? ` wss://${h} ws://${h}` : ''
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // blob: = files the page itself already holds (pdf.js reads the preview's blob URL from its worker)
    `connect-src 'self' blob:${ws}`,
    "media-src 'self' data: blob:",
    "worker-src 'self'",
    `frame-src 'self'${PHONE_CHECK_FRAMES}`,
    `child-src 'self'${PHONE_CHECK_FRAMES}`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/** Path of the fixed receiver document artifact and HTML / SVG preview frames load (tab 5 "아티팩트 격리 규칙"). */
export const SANDBOX_FRAME_PATH = '/sandbox/frame'

/**
 * The policy of everything that runs in a sandbox frame, minus the parts that depend on how it is delivered.
 * web/src/lib/artifacts.ts (artifactCsp) builds the same directives for the meta tag it puts first in every frame
 * document; tests/unit/d-web.test.ts checks the two stay equal.
 */
export function sandboxPolicy(vendor: string[]): string {
  const v = vendor.join(' ')
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' data: blob: ${v}`,
    `style-src 'unsafe-inline' ${v}`,
    'img-src data: blob:',
    `font-src ${v}`,
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    'media-src data: blob:',
    "base-uri 'none'",
  ].join('; ')
}

/**
 * Response CSP of /sandbox/frame: `sandbox allow-scripts` (an opaque origin even if someone opens the URL directly or
 * frames it without the attribute), the sandbox policy with this server's /vendor/ (the origin the request came in
 * on: relay address or the office address; http and https both, the TLS may end before this server), and only this
 * server may frame it. frame-ancestors also makes browsers ignore the X-Frame-Options: DENY every page gets.
 */
export function frameCsp(host: string): string {
  const origins = [`https://${host}`, `http://${host}`]
  return `sandbox allow-scripts; ${sandboxPolicy(origins.map((o) => `${o}/vendor/`))}; frame-ancestors ${origins.join(' ')}`
}

/**
 * The receiver: a fixed document with no content of its own. It says "ready" to its parent, takes one document from
 * the parent (event.source === parent only) and writes it over itself; the document keeps this response's CSP.
 * Everything the AI or a file wrote arrives only through postMessage, never through the URL. A "ping" from the parent
 * gets "ready" again: a parent that missed the first one (its listener came after a fast, cached load) showed an empty
 * frame for good.
 *
 * Before anything of the document runs, the receiver takes away what CSP does not cover (docs/DECISIONS.md "Artifact
 * frames: no direct connections"): WebRTC, WebTransport and camera/microphone are removed from this realm, and the
 * document cannot make a new realm where they would be back. A nested frame (srcdoc, javascript:, blob:, data:,
 * about:blank) is a fresh window with every API restored, and CSP frame-src does not stop srcdoc or javascript: frames.
 * So iframe/frame/object/embed elements are removed the moment they appear, in the document and in every shadow root;
 * shadow roots are watched from the moment they exist and cannot be cloned (a clone would not be watched); declarative
 * shadow roots, which the watcher could not see into, are off in the first write and every HTML parser the document
 * could call later (document.write/open, setHTMLUnsafe, parseHTMLUnsafe) is turned off, as is window.open (WebKit
 * loads a javascript: URL given to window.open(…, '_self') as a new document in a fresh window). The watcher uses
 * only built-ins taken before the document runs, so a document that changes prototypes cannot blind it. Workers are
 * blocked by worker-src 'none' (and have no WebRTC). Known escapes and the residual risks: tests/unit/d-web.test.ts,
 * web/test/e2e/sandbox-exfil.spec.ts.
 */
const RECEIVER_SCRIPT = `(function () {
  "use strict";
  var W = window, D = document, O = Object, N = null, i;
  var call = Function.prototype.call.bind(Function.prototype.call);
  var lock = function (o, k, v) { try { O.defineProperty(o, k, { value: v, writable: false, configurable: false, enumerable: false }); } catch (e) {} };
  var off = function (what) { return function () { throw new TypeError(what + " is turned off in artifacts"); }; };
  var getter = function (P, k) { var d = O.getOwnPropertyDescriptor(P, k); return d && d.get; };
  // 1. no direct connections from this realm
  var names = O.getOwnPropertyNames(W);
  for (i = 0; i < names.length; i++) if (/^(webkit|moz)?RTC|^WebTransport/.test(names[i])) lock(W, names[i], undefined);
  lock(navigator, "mediaDevices", undefined);
  // 2. no nested frames, in the document or any shadow root
  var qsa = Element.prototype.querySelectorAll, dqsa = Document.prototype.querySelectorAll, fqsa = DocumentFragment.prototype.querySelectorAll;
  var removeChild = Node.prototype.removeChild, observe = MutationObserver.prototype.observe, attach = Element.prototype.attachShadow;
  var parentNode = getter(Node.prototype, "parentNode"), nodeType = getter(Node.prototype, "nodeType"), localName = getter(Element.prototype, "localName");
  var shadowRoot = getter(Element.prototype, "shadowRoot"), addedNodes = getter(MutationRecord.prototype, "addedNodes");
  var nlLength = getter(NodeList.prototype, "length"), nlItem = NodeList.prototype.item;
  var FRAMES = O.create(N); FRAMES.iframe = FRAMES.frame = FRAMES.object = FRAMES.embed = FRAMES.fencedframe = FRAMES.portal = 1;
  var OPTS = O.create(N); OPTS.childList = true; OPTS.subtree = true; O.freeze(OPTS);
  var watch;
  var kill = function (n) { try { var p = call(parentNode, n); if (p) call(removeChild, p, n); } catch (e) {} };
  var scrub = function (n) {
    try {
      if (call(nodeType, n) !== 1) return;
      if (FRAMES[call(localName, n)]) return kill(n);
      var sr = call(shadowRoot, n), all = call(qsa, n, "*"), k, m, el;
      if (sr) watch(sr);
      for (k = 0, m = call(nlLength, all); k < m; k++) {
        el = call(nlItem, all, k);
        if (FRAMES[call(localName, el)]) kill(el);
        else if ((sr = call(shadowRoot, el))) watch(sr);
      }
    } catch (e) {}
  };
  var mo = new MutationObserver(function (records) {
    for (var a = 0; a < records.length; a++) {
      var list = call(addedNodes, records[a]);
      for (var b = 0, m = call(nlLength, list); b < m; b++) scrub(call(nlItem, list, b));
    }
  });
  watch = function (root) {
    call(observe, mo, root, OPTS);
    var all = call(call(nodeType, root) === 9 ? dqsa : fqsa, root, "*");
    for (var k = 0, m = call(nlLength, all); k < m; k++) scrub(call(nlItem, all, k));
  };
  lock(Element.prototype, "attachShadow", function attachShadow(init) {
    var o = O.create(N), x = init == N ? N : O(init);
    if (x) { o.mode = x.mode; o.delegatesFocus = !!x.delegatesFocus; if (x.slotAssignment !== undefined) o.slotAssignment = x.slotAssignment; o.serializable = !!x.serializable; }
    var s = call(attach, this, x ? o : init);
    try { watch(s); } catch (e) { kill(this); throw e; }
    return s;
  });
  // 3. no declarative shadow roots, no HTML parsing after the first write
  var open = D.open, write = D.write, close = D.close, docs = [Document.prototype, W.HTMLDocument && HTMLDocument.prototype, D];
  for (i = 0; i < docs.length; i++) if (docs[i]) { lock(docs[i], "write", off("document.write")); lock(docs[i], "writeln", off("document.writeln")); lock(docs[i], "open", off("document.open")); }
  if (Element.prototype.setHTMLUnsafe) lock(Element.prototype, "setHTMLUnsafe", off("setHTMLUnsafe"));
  if (W.ShadowRoot && ShadowRoot.prototype.setHTMLUnsafe) lock(ShadowRoot.prototype, "setHTMLUnsafe", off("setHTMLUnsafe"));
  if (Document.parseHTMLUnsafe) lock(Document, "parseHTMLUnsafe", off("parseHTMLUnsafe"));
  // window.open: the sandbox gives no popups, so the only thing it can still do is load a document into this frame,
  // and WebKit then runs a javascript: URL into a fresh window (the frame's own location / links do not)
  lock(W, "open", off("window.open"));
  watch(D);
  // 4. take the one document from the parent, and write it once this receiver has loaded: written while the receiver
  // was still loading, Chromium gave the frame one load for both, so the host (SandboxFrame), which counts loads to see
  // the document leave, missed the next one (QA TC-218: a blank frame and no notice)
  var done = false, loaded = false, html = N;
  var render = function () {
    call(open, D);
    call(write, D, html.replace(/shadowrootmode/gi, "$&_"));
    call(close, D);
  };
  W.addEventListener("load", function () { loaded = true; if (html !== N) W.setTimeout(render, 0); });
  W.addEventListener("message", function (e) {
    if (done || e.source !== window.parent) return;
    var d = e.data;
    if (d && d.source === "mycel-host" && d.type === "ping") { window.parent.postMessage({ source: "mycel-frame", type: "ready" }, "*"); return; }
    if (!d || d.source !== "mycel-host" || d.type !== "render" || typeof d.html !== "string") return;
    done = true;
    html = d.html;
    if (loaded) render();
  });
  window.parent.postMessage({ source: "mycel-frame", type: "ready" }, "*");
})();`

export const SANDBOX_RECEIVER = `<!doctype html><html><head><meta charset="utf-8"><title></title></head><body><script>
${RECEIVER_SCRIPT}
</script></body></html>`

function serveSandboxFrame(host: string | null): Response {
  const h = cleanHost(host)
  if (!h) return new Response('Bad Host header', { status: 400 })
  return new Response(SANDBOX_RECEIVER, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': frameCsp(h),
      'cache-control': 'no-cache',
      'referrer-policy': 'no-referrer',
      'cross-origin-resource-policy': 'same-origin',
      // no name lookups ahead of time for links in the frame (Chromium, WebKit, Firefox read it; it does not stop
      // <link rel=preconnect> in WebKit, see docs/DECISIONS.md)
      'x-dns-prefetch-control': 'off',
    },
  })
}

const devPage = (port: number) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${PRODUCT.displayName}</title></head><body style="font-family:system-ui;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.6">
<h1>${PRODUCT.displayName} — dev server</h1>
<p>The API is running on port ${port}. The web app is not built yet.</p>
<p>Run <code>bun run --cwd web dev</code> and open <a href="${WEB_DEV_URL}">${WEB_DEV_URL}</a> (it proxies <code>/api</code> here), or build it with <code>bun run --cwd web build</code>.</p>
</body></html>`

/** Resolve a URL path inside `root` without leaving it (no "..", no dotfiles, no symlink escapes). Null if not a file. */
export function safeFile(root: string, urlPath: string): string | null {
  let rel: string
  try {
    rel = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  rel = rel.replace(/^\/+/, '')
  if (!rel || rel.includes('\0') || rel.includes('\\')) return null
  const parts = rel.split('/')
  if (parts.some((p) => p === '' || p === '..' || p.startsWith('.'))) return null
  const file = path.resolve(root, ...parts)
  if (!file.startsWith(root + path.sep)) return null
  try {
    const real = fs.realpathSync(file)
    const realRoot = fs.realpathSync(root)
    if (!real.startsWith(realRoot + path.sep)) return null
    return fs.statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

export interface WebOptions {
  dist: string
  dev: boolean
  devPort: number
  /** the team's logo (the server: <data>/team-icon, admin/team-icon.ts; the mock: in memory), served only at
   * /team-icon (the top of the rail). Absent or null: the default icon there. */
  teamIcon?: () => TeamIconFile | null
  /** the web folders of the builds this server kept besides the current one (newest first; routes/web.ts
   * olderWebRoots): a hashed /assets/ file the current build does not have is served from there, so a tab still running
   * the build before an update keeps loading its lazy parts (the file panel, the viewers) until it moves to the new
   * build by itself (components/Layout.tsx UpdateWatcher). Without it, such a tab got 404 and the page reloaded on the
   * first file it opened (web/src/lib/chunk-reload.ts). */
  older?: () => string[]
}

/** The web folders of the other builds kept next to this one: `dist` is app/current/web, a link into
 * app/versions/<v>/web on an installed server (system/prune.ts keeps the previous version, and a version switched from
 * within the hour); the same folder of every other version there, newest name first. None for a web folder that is not
 * in a version folder (a development checkout, the mock server). */
export function olderWebRoots(dist: string): string[] {
  let real: string
  try {
    real = fs.realpathSync(dist)
  } catch {
    return []
  }
  const version = path.dirname(real)
  const versions = path.dirname(version)
  if (path.basename(real) !== 'web' || path.basename(versions) !== 'versions') return []
  let names: string[]
  try {
    names = fs.readdirSync(versions)
  } catch {
    return []
  }
  return names
    .filter((n) => n !== path.basename(version) && /^\d+\.\d+\.\d+/.test(n) && !n.endsWith('.partial'))
    .sort((a, b) => compareVersions(b, a))
    .map((n) => path.join(versions, n, 'web'))
    .filter((d) => {
      try {
        return fs.statSync(d).isDirectory()
      } catch {
        return false
      }
    })
}

/** How long olderWebRoots' answer is used again (cachedOlderWebRoots): a missing /assets/ file needs no sign-in, so
 * a stream of them must not read the version folders each time; a new build (app/current pointing elsewhere) asks again
 * at once. */
export const OLDER_ROOTS_TTL_MS = 30_000

/** olderWebRoots for `dist`, kept OLDER_ROOTS_TTL_MS and while app/current points to the same build (routes/web.ts) */
export function cachedOlderWebRoots(dist: string, now: () => number = Date.now): () => string[] {
  let kept: { at: number; real: string; roots: string[] } | null = null
  return () => {
    let real: string
    try {
      real = fs.realpathSync(dist)
    } catch {
      return []
    }
    const t = now()
    if (!kept || kept.real !== real || t - kept.at >= OLDER_ROOTS_TTL_MS) kept = { at: t, real, roots: olderWebRoots(dist) }
    return kept.roots
  }
}

/** A hashed /assets/ file of an older build this server still keeps (WebOptions.older), or null. Hashed names are
 * never reused for other bytes, so the file is the one the old page asked for. */
export function olderAsset(p: string, o: Pick<WebOptions, 'older'>): string | null {
  if (!p.startsWith('/assets/') || !o.older) return null
  let roots: string[]
  try {
    roots = o.older()
  } catch {
    return null
  }
  for (const r of roots) {
    const file = safeFile(path.resolve(r), p)
    if (file) return file
  }
  return null
}

// ---------------- the team logo (shared/src/team-icon.ts) ----------------
/** The policy of the logo and the default icon: an image only, never a document that runs anything. */
export const ICON_CSP = "default-src 'none'; sandbox"
/** /team-icon?v=<the current version> is cached for good; anything else (no or an older version) only briefly */
const ICON_CACHE_LONG = 'public, max-age=31536000, immutable'
const ICON_CACHE_SHORT = 'public, max-age=300'
/** the default when no logo is set: the mark the PWA uses (web/public/icons) */
const DEFAULT_TEAM_ICON = 'icons/icon-512.png'
/**
 * Icon addresses browsers and systems ask for on their own (bookmarks, Safari, Windows, iOS home screen): always this
 * file of the build, the product's icon, also with a team logo set (the logo shows only inside the page).
 */
const WELL_KNOWN_ICONS: Record<string, string> = {
  '/favicon.ico': 'favicon.ico',
  '/apple-touch-icon.png': 'icons/apple-touch-icon.png',
  '/apple-touch-icon-precomposed.png': 'icons/apple-touch-icon.png',
}

function iconHeaders(type: string, cache: string): Record<string, string> {
  return {
    'content-type': type,
    'x-content-type-options': 'nosniff',
    'content-security-policy': ICON_CSP,
    'content-disposition': 'inline',
    'cache-control': cache,
    'cross-origin-resource-policy': 'same-origin',
  }
}

/** The logo with its exact type and nothing else about the team (no name, no dates). */
function logoResponse(req: Request, url: URL, icon: TeamIconFile): Response {
  const headers = { ...iconHeaders(icon.type, url.searchParams.get('v') === icon.version ? ICON_CACHE_LONG : ICON_CACHE_SHORT), etag: `"${icon.version}"` }
  if (req.headers.get('if-none-match')?.split(',').some((t) => t.trim().replace(/^W\//, '') === headers.etag)) return new Response(null, { status: 304, headers })
  return new Response(icon.bytes, { headers })
}

/** GET /team-icon: the logo, or the default icon when none is set. */
function serveTeamIcon(req: Request, url: URL, icon: TeamIconFile | null, root: string): Response {
  if (icon) return logoResponse(req, url, icon)
  const file = safeFile(root, '/' + DEFAULT_TEAM_ICON)
  if (!file) return new Response('Not found', { status: 404 })
  return new Response(Bun.file(file), { headers: iconHeaders('image/png', ICON_CACHE_SHORT) })
}

/** The policy of an SVG under /icons/ (the logos in External services › Discover, web/public/icons/connectors): served
 * from the team's own address, so opened on its own it runs nothing and loads nothing, like the team logo (ICON_CSP);
 * only its own styles apply. */
export const SVG_ICON_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
/** an SVG under /icons/: the name of the file served decides, not how the address spelled it (`%2Esvg`) */
const iconSvg = (p: string, file: string) => file.toLowerCase().endsWith('.svg') && decodeURIComponent(p).startsWith('/icons/')

/** A path whose last part has a file extension (a static file, not a page of the app). */
const hasExtension = (p: string) => /\.[A-Za-z0-9]{1,10}$/.test(p.slice(p.lastIndexOf('/') + 1))

/** The notice index files (scripts/release-notices.ts, in web/dist/licenses/ or a bundle's web/licenses/): the
 * manifest names the exact release and every package with its version and hashes, README.txt lists the open review
 * items with package versions. That is the build fingerprint /api/health hides from signed-out callers on the
 * internet (routes/web.ts decides who gets them). LICENSE, NOTICE and the package notices themselves are not here. */
const NOTICE_INDEX = ['licenses/manifest.json', 'licenses/README.txt']
/**
 * Is this URL one of the notice index files? Decided by the file that would be served (device and inode), not by its
 * name, so no spelling gets around it: `%6D`, another case on a case-insensitive disk (the office Mac, which also folds
 * characters such as U+017F "ſ" to "s"), `licenses//`, a hard link or a symlink.
 */
export function isNoticeIndex(dist: string, urlPath: string): boolean {
  // the bulk of the static requests: hashed app and vendor files, never the notice folder (safeFile refuses `..`)
  if (urlPath.startsWith('/assets/') || urlPath.startsWith('/vendor/')) return false
  const root = path.resolve(dist)
  const file = safeFile(root, urlPath)
  if (!file) return false
  try {
    const served = fs.statSync(file)
    return NOTICE_INDEX.some((rel) => {
      try {
        const n = fs.statSync(path.join(root, rel))
        return n.ino === served.ino && n.dev === served.dev
      } catch { return false }
    })
  } catch { return false }
}

// ---------------- compressed copies and revalidation (docs/DECISIONS.md "First load: compressed files, one language, formatting on demand") ----------------
/**
 * The files the web build keeps a compressed copy of, next to the file (web/scripts/compress-dist.ts writes `<file>.br`
 * and `<file>.gz` for these, once per build, and imports this list; tests/unit/d-web-compress.test.ts).
 */
export const COMPRESSIBLE = /\.(?:js|mjs|cjs|css|html|svg|json|webmanifest|map|txt|md|xml|wasm|ttf|otf|ico)$/i
/** files the build never compresses: the notice folder (scripts/release-notices.ts writes it again in a bundle) */
export const NOT_COMPRESSED_DIRS = ['licenses']

type Encoding = 'br' | 'gzip'
const COPY_STALE_MS = 60_000
/** What the browser takes, best first: Brotli, then gzip (Chrome sends `br` only over https; on a LAN address it is
 * gzip). A coding with q=0 is refused, `*` stands for any coding not named. */
export function acceptedEncodings(header: string | null): Encoding[] {
  if (!header) return []
  const q = new Map<string, number>()
  for (const part of header.split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';')
    if (!name) continue
    const qp = params.map((x) => x.trim()).find((x) => x.startsWith('q='))
    const v = qp ? Number(qp.slice(2)) : 1
    q.set(name, Number.isFinite(v) ? v : 0)
  }
  const ok = (e: string) => (q.get(e) ?? (e === 'gzip' ? q.get('x-gzip') : undefined) ?? q.get('*') ?? 0) > 0
  return (['br', 'gzip'] as const).filter(ok)
}

/** The served file's validator: its size and time, and the coding (each coding is its own representation). */
const etagOf = (st: fs.Stats, enc: Encoding | null) => `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}${enc ? '-' + enc : ''}"`
const notModified = (req: Request, etag: string) => !!req.headers.get('if-none-match')?.split(',').some((t) => t.trim().replace(/^W\//, '') === etag)

/**
 * A static file of the build as the browser asked for it: the build's compressed copy when the browser takes one
 * (Content-Encoding, Vary: Accept-Encoding), an ETag and Last-Modified on every file, and 304 for a revalidation that
 * matches (index.html, sw.js and the manifest are no-cache: each visit asks, and gets a few hundred bytes back, not the
 * file again).
 */
function staticResponse(req: Request, file: string, rel: string): Response {
  const st = fs.statSync(file)
  let served = file
  let enc: Encoding | null = null
  const compressible = COMPRESSIBLE.test(file) && !NOT_COMPRESSED_DIRS.some((d) => rel === d || rel.startsWith(d + '/'))
  if (compressible) {
    for (const e of acceptedEncodings(req.headers.get('accept-encoding'))) {
      const copy = `${file}.${e === 'br' ? 'br' : 'gz'}`
      try {
        // a copy older than its file by more than a minute is of an earlier version (the file was changed by hand
        // after the build): the file goes out as it is. A bundle copies both in any order, seconds apart at most
        const c = fs.statSync(copy)
        if (c.isFile() && c.mtimeMs + COPY_STALE_MS >= st.mtimeMs) { served = copy; enc = e; break }
      } catch { /* no copy of this coding: a build without compress-dist (bun run build:app), or a small file */ }
    }
  }
  const headers = new Headers({ etag: etagOf(st, enc), 'last-modified': st.mtime.toUTCString() })
  if (compressible) headers.set('vary', 'Accept-Encoding')
  if (enc) {
    headers.set('content-encoding', enc)
    headers.set('content-type', Bun.file(file).type)
  }
  if (notModified(req, headers.get('etag')!)) return new Response(null, { status: 304, headers })
  return new Response(Bun.file(served), { headers })
}

/** The handler behind GET * (also used by the web client's mock server in its end-to-end tests). */
export function serveWeb(req: Request, o: WebOptions): Response | null {
  const url = new URL(req.url)
  const p = url.pathname
  if (p === '/api' || p.startsWith('/api/')) return null
  const root = path.resolve(o.dist)

  // desktop installers: routes/downloads.ts (signed-in people only) answers these before this handler runs
  if (p.startsWith('/downloads/')) return new Response('Not found', { status: 404 })
  if (p === SANDBOX_FRAME_PATH) return serveSandboxFrame(url.host)

  // the team's logo (the image at the top of the rail), or the default when none is set; the tab and app icons below are
  // always the product's
  if (p === TEAM_ICON_PATH) return serveTeamIcon(req, url, o.teamIcon?.() ?? null, root)
  const wellKnown = WELL_KNOWN_ICONS[p]

  const index = path.join(root, 'index.html')
  if (!fs.existsSync(index)) {
    if (o.dev) return new Response(devPage(o.devPort), { headers: { 'content-type': 'text/html; charset=utf-8' } })
    return new Response(`${PRODUCT.displayName}: web app missing (${root})`, { status: 500 })
  }

  // the compressed copies are sent in place of their file, never as files of their own
  const copyOfFile = /\.(?:br|gz)$/i.test(p) && COMPRESSIBLE.test(p.replace(/\.(?:br|gz)$/i, ''))
  const file = p === '/' || p === '/index.html' || copyOfFile ? null : safeFile(root, wellKnown ? '/' + wellKnown : p)
  if (file) {
    const res = staticResponse(req, file, path.relative(fs.realpathSync(root), file).split(path.sep).join('/'))
    const h = res.headers
    if (p.startsWith('/assets/')) h.set('cache-control', 'public, max-age=31536000, immutable')
    else if (p.startsWith('/vendor/')) {
      h.set('access-control-allow-origin', '*')
      h.set('cross-origin-resource-policy', 'cross-origin')
      h.set('cache-control', /\/vendor\/(chunk|asset)-[a-z0-9]+\.\w+$/.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache')
    } else if (p === '/sw.js') {
      h.set('cache-control', 'no-cache')
      h.set('service-worker-allowed', '/')
    } else {
      h.set('cache-control', 'no-cache')
      if (p.endsWith('.webmanifest')) h.set('content-type', 'application/manifest+json')
    }
    if (p.endsWith('.html')) h.set('content-security-policy', appCsp(url.host))
    // safeFile decoded this path already, so decoding it again cannot throw
    if (iconSvg(p, file)) {
      h.set('content-security-policy', SVG_ICON_CSP)
      h.set('x-content-type-options', 'nosniff')
    }
    return res
  }
  // a hashed asset of the build before an update: the page that still runs it loads its part from there
  // (never a compressed copy by its own name, as for the current build; and a build prune removes meanwhile is a 404)
  const older = copyOfFile ? null : olderAsset(p, o)
  if (older) {
    try {
      const res = staticResponse(req, older, p.slice(1))
      res.headers.set('cache-control', 'public, max-age=31536000, immutable')
      return res
    } catch { /* gone between the look and the read: the 404 below */ }
  }
  // a missing hashed asset is a 404, not the app shell (a stale page would otherwise get HTML as JavaScript); so is any
  // other missing file (favicon.png, robots.txt …): an icon or a crawler must not get the app page as its file
  if (p.startsWith('/assets/') || p.startsWith('/vendor/') || p.startsWith('/icons/') || (hasExtension(p) && p !== '/index.html')) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' } })
  }
  const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': appCsp(url.host) }
  // an invite or team-link page opened on an iPhone: Apple's Smart App Banner ("Get" / "Open" for the phone app,
  // docs/DECISIONS.md "Get the app"), with no app-argument, so no token. Safari on iOS shows it; a WKWebView (our own
  // app) and computers never do, and computers get the page as before
  if (joinPagePath(p)) {
    headers.vary = 'User-Agent'
    const banner = iosBrowser(req.headers.get('user-agent') ?? '') ? smartAppBanner(APP_DOWNLOADS.iphone) : null
    if (banner) return new Response(withBanner(index, banner), { headers })
  }
  // the app shell as built: its icon links are the product's, also with a team logo set
  const shell = staticResponse(req, index, 'index.html')
  for (const [k, v] of Object.entries(headers)) shell.headers.set(k, v)
  if (headers.vary) shell.headers.set('vary', 'Accept-Encoding, User-Agent')
  return shell
}

/** index.html with the banner, kept until the file changes (a new build: its size or time differs) */
let bannerPage: { file: string; stamp: string; html: string } | null = null
function withBanner(index: string, banner: string): string {
  const st = fs.statSync(index)
  const stamp = `${st.mtimeMs}:${st.size}:${banner}`
  if (bannerPage?.file !== index || bannerPage.stamp !== stamp) bannerPage = { file: index, stamp, html: fs.readFileSync(index, 'utf8').replace('</head>', `    ${banner}\n  </head>`) }
  return bannerPage.html
}

/** An iPhone, iPad or iPod (an iPad in desktop mode says "Macintosh" and gets no banner, like a computer). */
const iosBrowser = (ua: string) => /\b(iPhone|iPad|iPod)\b/.test(ua)
