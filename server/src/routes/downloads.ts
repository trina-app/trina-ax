// /downloads/*: the desktop app installers the owner put in <data>/downloads (index.json lists them; office mode:
// `teamax desktop add`, server/src/office/desktop.ts). Shown under Settings → Apps.
// - Signed-in people only, like every other page of the team's data: a session (cookie or bearer) is required and a
//   temporary password must be replaced first. Before this the folder was public, so anyone who knew the internet
//   address could fetch the office's kit build (it carries the team's address) and index.json.
// - Installers are 110–200 MB and often come through the Cloudflare tunnel: whole files and a resumed download
//   (Range: bytes=N- or N-<last byte>) go out as fileBody() of team-files/download.ts: on Linux Bun.file (sendfile,
//   constant memory) and Bun.file().slice(N) to the end of the file (measured: Bun 1.3.12 ends that body correctly,
//   direct and when the body is read; only slices that stop before the end lose their end); on the office Mac never
//   sendfile, which can hold the whole server when a client reads slowly (QA TC-222): read whole (installers stay
//   under its WHOLE_MAX, so they keep their Content-Length). Any other range comes from the bounded pull stream there.
// - Only index.json, latest.yml (electron-updater's feed file the office updater puts next to the Windows installer,
//   docs/OFFICE.md "자동 업데이트"), <channel>.json (the signed release that names that installer, which the Windows app
//   checks before it installs), latest-mac.yml and the Mac update zip it names (the Mac app's feed, office/update.ts
//   offerMac; the zip is no installer, so index.json does not list it), latest-linux.yml / latest-linux-arm64.yml and
//   the AppImage each names in its files list (the Linux app's feed, office/update.ts offerLinux; not in index.json
//   either) and the files index.json lists are served (one
//   name, no folders), each opened like a team file
//   (O_NOFOLLOW, a regular file with one link), once, and sent from that open file: a symlink, hard link or stray
//   file in the folder stays private.
// - Cache-Control: private, so Cloudflare (which caches .exe / .dmg by extension) never keeps a copy it could hand to
//   someone without a session (a zone "Cache Everything" rule would override that: docs/OFFICE.md says to keep
//   /downloads/* out of such rules), Vary: Cookie, Authorization for any other cache; CORP same-origin like the API
//   (sibling team addresses are the same site).
import fs from 'node:fs'
import path from 'node:path'
import type { Context } from 'hono'
import type { AppEnv } from '../http/env'
import type { AppContext } from '../context'
import { served } from '../http/served-stream'
import { contentDisposition, fileBody, parseRange, rangeStream, RANGE_MAX } from '../team-files/download'
import { openChecked } from '../team-files/place'
import { linuxOfferedIn, macOfferedIn, readIndex, SAFE_NAME } from '../office/desktop'
import { PRODUCT } from '@mycel/shared'

export const INSTALLER_TYPES: Record<string, string> = {
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.dmg': 'application/x-apple-diskimage',
  '.json': 'application/json; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.zip': 'application/zip',
  '.appimage': 'application/octet-stream',
}
/** served without being listed in index.json: the list itself, the desktop app's update feed file and the signed release
 * manifest that names its installer (office/update.ts placeSignedManifest; the Windows app checks it before installing) */
export const META_FILES = ['index.json', 'latest.yml', 'latest-mac.yml', 'latest-linux.yml', 'latest-linux-arm64.yml', 'stable.json', 'beta.json']

const text = (status: number, body: string, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra } })

/** GET|HEAD /downloads/<file> for a signed-in person (route module "web"). */
export async function downloadRoute(c: Context<AppEnv>, ctx: AppContext, dir: string | null): Promise<Response> {
  let auth = null
  try { auth = await ctx.services.sessions.resolve(c.req.raw, c.get('info')) } catch (e) { c.get('log').error('session lookup failed', { err: e }) }
  if (!auth) return text(401, `Sign in to ${PRODUCT.displayName} first, then download the app from Settings → Apps.\n`)
  if (auth.user.mustChangePassword) return text(403, 'Change your temporary password first.\n')
  return serveDownload(c.req.raw, c.req.path.slice('/downloads'.length), dir, c.get('info')?.via)
}

/** The file part (no auth check): tests and the route above. */
/** `via`: how the request came (through the team address: 'relay'; team-files/download.ts fileBody). */
export async function serveDownload(req: Request, sub: string, dir: string | null, via?: string): Promise<Response> {
  if (!dir || !fs.existsSync(dir)) return text(404, 'Not found\n')
  let name: string
  try { name = decodeURIComponent(sub.replace(/^\//, '')) } catch { return text(404, 'Not found\n') }
  const listed = META_FILES.includes(name) || (SAFE_NAME.test(name) && readIndex(dir).some((i) => i.file === name)) || macOfferedIn(dir)?.zip === name || linuxOfferedIn(dir).some((l) => l.appImage === name)
  if (!listed) return text(404, 'Not found\n')
  const file = path.join(path.resolve(dir), name)
  // the one open of this response (team-files/download.ts): the body is read from this descriptor, never from the name
  let opened: { fd: number; st: fs.Stats }
  try { opened = openChecked(file) } catch { return text(404, 'Not found\n') }
  // ours to close until a body takes it
  let ours = true
  const give = () => { ours = false; return opened.fd }
  try { return await answer(req, name, opened.st, give, via) } finally { if (ours) fs.closeSync(opened.fd) }
}

async function answer(req: Request, name: string, st: fs.Stats, give: () => number, via?: string): Promise<Response> {
  const size = st.size
  const etag = `"${st.ino.toString(36)}-${size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`
  const lastModified = st.mtime.toUTCString()
  const headers = new Headers({
    'Content-Type': INSTALLER_TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': 'private, no-cache',
    'Vary': 'Cookie, Authorization',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'ETag': etag,
    'Last-Modified': lastModified,
  })
  if (!META_FILES.includes(name)) headers.set('Content-Disposition', contentDisposition('attachment', name))
  const inm = req.headers.get('if-none-match')
  if (inm && inm.split(',').map((s) => s.trim()).includes(etag)) return new Response(null, { status: 304, headers })
  const head = req.method === 'HEAD'
  // If-Range: the copy the browser already has part of must be this exact file, else it gets the whole new one
  const ifRange = req.headers.get('if-range')
  const range = ifRange && ifRange !== etag && ifRange !== lastModified ? null : parseRange(req.headers.get('range'), size)
  if (range === 'bad') {
    headers.set('Content-Range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  if (!range) {
    headers.set('Content-Length', String(size))
    return new Response(head || size === 0 ? null : served(req, await fileBody(give(), 0, size, { relayed: via === 'relay', signal: req.signal })), { status: 200, headers })
  }
  if (range.end === size - 1) {
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    headers.set('Content-Length', String(size - range.start))
    return new Response(head ? null : served(req, await fileBody(give(), range.start, size, { relayed: via === 'relay', signal: req.signal })), { status: 206, headers })
  }
  const end = Math.min(range.end, range.start + RANGE_MAX - 1)
  headers.set('Content-Range', `bytes ${range.start}-${end}/${size}`)
  headers.set('Content-Length', String(end - range.start + 1))
  return new Response(head ? null : served(req, rangeStream(give(), range.start, end)), { status: 206, headers })
}
