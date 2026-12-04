// The release feed (docs/OFFICE.md "자동 업데이트", docs/INSTALL-LINUX.md "업데이트"), a Cloudflare Worker on the feed's
// host in front of the private R2 bucket (binding BUCKET); both are the product's release channel
// (shared/src/release-channel.ts). Deployed by scripts/release/hosting.ts, which sets DIR to RELEASE_CHANNEL.officeDir.
//
// Read-only: GET / HEAD of
//   <DIR>/<channel>.json                   the office's signed manifest                       never cached
//   <DIR>/<version>/<file>                 office zip, Windows installer, latest.yml          immutable
//   server/<channel>.json and .sig         the Linux servers' channel head and its signature  never cached
//   server/<version>/<file>.json and .sig  release.json, the bundles' file lists, signatures  never cached
//   server/<version>/<file>                update archives and install kits                   immutable
//   plugins/<id>/<version>/<file>          official plugin packages (docs/PLUGINS.md)          immutable
//   apps/android/<version>/<file>          the Android app's APK for people who install it     immutable
//                                          themselves (the website's download links)
//   models/whisper/ggml-<name>-<sha8>.bin  the speech model the Windows app fetches on first use  immutable
//                                          (desktop/src/main/whisper-dictation.ts checks its sha256; the name carries its
//                                          first 8 hex digits, so a new model is a new path)
//   ip                                     the caller's own address as Cloudflare saw it       never cached
// with Range for resumed downloads. Nothing is listed; every other path is 404. `ip` is how a team server learns its
// public exit address (server/src/tools/egress.ts: web_fetch refuses it, so a page cannot send the AI back through the
// server's own router); it answers only what the caller already knows, and keeps nothing. The signatures and the hashes in the
// manifests are what the installations trust, not this server (scripts/release/publish.ts, publish-server.ts); a plugin
// package is trusted only by the digests pinned in the official list inside the signed release.
const DIR = 'office'
const VERSION = '\\d{1,4}\\.\\d{1,4}\\.\\d{1,6}(?:-[0-9A-Za-z]+(?:\\.[0-9A-Za-z]+){0,3})?'
const FILE = '[A-Za-z0-9][A-Za-z0-9._+-]{0,150}'
const PLUGIN = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*){2,}'
const KEY = new RegExp(`^(?:${DIR}\\/(?:(?:stable|beta)\\.json|${VERSION}\\/${FILE})|server\\/(?:(?:stable|beta)\\.json(?:\\.sig)?|${VERSION}\\/${FILE})|plugins\\/${PLUGIN}\\/${VERSION}\\/${FILE}|apps\\/android\\/${VERSION}\\/${FILE}\\.apk|models\\/whisper\\/ggml-[a-z0-9][a-z0-9._-]{0,60}-[0-9a-f]{8}\\.bin)$`)
const MANIFEST = new RegExp(`^(?:${DIR}\\/(?:stable|beta)\\.json|server\\/.*\\.(?:json|sig))$`)

const text = (status, body, extra = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } })

export default {
  async fetch(req, env) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'Method not allowed\n', { allow: 'GET, HEAD' })
    const url = new URL(req.url)
    let key
    try { key = decodeURIComponent(url.pathname).replace(/^\/+/, '') } catch { return text(404, 'Not found\n') }
    // publish-server.ts checks this line before it uploads: a Worker deployed before server/ was served says only "Office updates"
    if (key === '') return text(200, `Updates: ${DIR}/, server/, plugins/\n`)
    if (key === 'ip') {
      // with Cloudflare's pseudo-IPv4 ("overwrite headers") CF-Connecting-IP is a made-up 240.0.0.0/4 address and the
      // real IPv6 one is in CF-Connecting-IPv6; only then is that header read (otherwise a caller could choose it)
      const seen = req.headers.get('cf-connecting-ip') || ''
      const ip = (!seen || /^(24\d|25[0-5])\./.test(seen) ? req.headers.get('cf-connecting-ipv6') : '') || seen
      if (!/^[0-9A-Fa-f.:]{2,45}$/.test(ip)) return text(404, 'Not found\n')
      return text(200, `${ip}\n`)
    }
    if (!KEY.test(key)) return text(404, 'Not found\n')
    const obj = await env.BUCKET.get(key, { range: req.headers, onlyIf: req.headers })
    if (obj === null) return text(404, 'Not found\n')
    const headers = new Headers()
    obj.writeHttpMetadata(headers)
    headers.set('etag', obj.httpEtag)
    headers.set('accept-ranges', 'bytes')
    headers.set('x-content-type-options', 'nosniff')
    headers.set('cache-control', MANIFEST.test(key) ? 'no-cache, no-store' : 'public, max-age=31536000, immutable')
    if (!('body' in obj)) return new Response(null, { status: 304, headers }) // If-None-Match matched
    let status = 200
    if (obj.range && req.headers.has('range')) {
      const size = obj.size
      const start = 'suffix' in obj.range ? size - obj.range.suffix : obj.range.offset ?? 0
      const len = 'suffix' in obj.range ? obj.range.suffix : obj.range.length ?? size - start
      headers.set('content-range', `bytes ${start}-${start + len - 1}/${size}`)
      headers.set('content-length', String(len))
      status = 206
    } else {
      headers.set('content-length', String(obj.size))
    }
    return new Response(req.method === 'HEAD' ? null : obj.body, { status, headers })
  },
}
