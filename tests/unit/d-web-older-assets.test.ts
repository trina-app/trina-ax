// A tab still running the build before a server update loads its lazy parts from the previous build this server keeps
// (server/src/routes/web-static.ts olderWebRoots, olderAsset): every build renames its hashed chunks, and the server
// served only the current build's, so the first file such a tab opened reloaded the whole page
// (docs/AGENTS/plan/20261211-0344-stale-tab-assets.md).
import { beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { cachedOlderWebRoots, OLDER_ROOTS_TTL_MS, olderAsset, olderWebRoots, serveWeb } from '../../server/src/routes/web-static'
import { WORK } from '../lib/env'

const BASE = path.join(WORK, 'd-web-older-assets')
const APP = path.join(BASE, 'app')
const VERSIONS = path.join(APP, 'versions')
const CUR = '0.48.1-dev.20261211015826'
const PREV = '0.48.1-dev.20261211012625'
const OLDEST = '0.48.1-dev.9'
const DIST = path.join(APP, 'current', 'web')

function write(p: string, s: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, s)
}
const get = (p: string, headers: Record<string, string> = {}) => serveWeb(new Request(`http://x${p}`, { headers }), { dist: DIST, dev: false, devPort: 0, older: () => olderWebRoots(DIST) })!

beforeAll(() => {
  fs.rmSync(BASE, { recursive: true, force: true })
  write(path.join(VERSIONS, CUR, 'web', 'index.html'), '<!doctype html><div id="root"></div>')
  write(path.join(VERSIONS, CUR, 'web', 'assets', 'FilePanel-NEW.js'), 'new')
  write(path.join(VERSIONS, PREV, 'web', 'index.html'), '<!doctype html><div id="root"></div>')
  write(path.join(VERSIONS, PREV, 'web', 'assets', 'FilePanel-OLD.js'), 'old')
  write(path.join(VERSIONS, PREV, 'web', 'sw.js'), 'old sw')
  write(path.join(VERSIONS, OLDEST, 'web', 'assets', 'PdfView-OLDEST.js'), 'oldest')
  // not version folders: an update that died, a staging folder
  write(path.join(VERSIONS, `${PREV}.partial`, 'web', 'assets', 'Half-PART.js'), 'partial')
  write(path.join(VERSIONS, '.staging-x', 'web', 'assets', 'Stage-STG.js'), 'staging')
  write(path.join(BASE, 'outside', 'secret.txt'), 'top secret')
  // a link in an old build's assets that leads out of its folder, and an old build's compressed copy
  fs.symlinkSync(path.join(BASE, 'outside', 'secret.txt'), path.join(VERSIONS, PREV, 'web', 'assets', 'Leak-LNK.js'))
  write(path.join(VERSIONS, PREV, 'web', 'assets', 'FilePanel-OLD.js.br'), 'brotli bytes')
  // a version name that sorts wrong as text: 0.48.10 is newer than 0.48.9
  write(path.join(VERSIONS, '0.48.10', 'web', 'assets', 'Ten-TEN.js'), 'ten')
  fs.symlinkSync(path.join('versions', CUR), path.join(APP, 'current'))
})

describe('older builds\' assets', () => {
  test('the other version folders, newest first; none outside app/versions', () => {
    expect(olderWebRoots(DIST)).toEqual([path.join(VERSIONS, '0.48.10', 'web'), path.join(VERSIONS, PREV, 'web'), path.join(VERSIONS, OLDEST, 'web')])
    expect(olderWebRoots(path.join(VERSIONS, CUR, 'web'))).toEqual(olderWebRoots(DIST))
    expect(olderWebRoots(path.join(BASE, 'outside'))).toEqual([])
    expect(olderWebRoots(path.join(BASE, 'missing'))).toEqual([])
  })

  test('the current build answers first; a chunk of an earlier build comes from its folder, cached for good', async () => {
    const cur = get('/assets/FilePanel-NEW.js')
    expect(cur.status).toBe(200)
    expect(await cur.text()).toBe('new')
    for (const [p, body] of [['/assets/FilePanel-OLD.js', 'old'], ['/assets/PdfView-OLDEST.js', 'oldest']]) {
      const r = get(p)
      expect({ p, status: r.status }).toEqual({ p, status: 200 })
      expect(await r.text()).toBe(body)
      expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
      expect(r.headers.get('content-type')).toContain('javascript')
    }
  })

  test('only /assets/: not an old build\'s other files, not a half-installed or staging folder, no way out', () => {
    for (const p of ['/assets/Half-PART.js', '/assets/Stage-STG.js', '/assets/gone-123.js', '/assets/..%2f..%2f..%2f..%2foutside%2fsecret.txt', '/assets/%2e%2e/sw.js', '/assets/Leak-LNK.js', '/assets/..%5c..%5coutside%5csecret.txt', '/assets/x%5cFilePanel-OLD.js', '/assets/FilePanel-OLD.js.br']) {
      expect({ p, status: get(p).status }).toEqual({ p, status: 404 })
    }
    // the service worker and the app page are always the current build's
    expect(olderAsset('/sw.js', { older: () => olderWebRoots(DIST) })).toBeNull()
    expect(get('/sw.js').status).toBe(404)
    expect(get('/files').headers.get('content-type')).toContain('text/html')
  })

  test('no older roots (a checkout, the mock server) or a failing list: a 404 as before', () => {
    expect(olderAsset('/assets/FilePanel-OLD.js', {})).toBeNull()
    expect(olderAsset('/assets/FilePanel-OLD.js', { older: () => { throw new Error('gone') } })).toBeNull()
    expect(serveWeb(new Request('http://x/assets/FilePanel-OLD.js'), { dist: DIST, dev: false, devPort: 0 })!.status).toBe(404)
  })

  test('the list is read again after OLDER_ROOTS_TTL_MS or when app/current moves, not on every miss', () => {
    let now = 1_000
    const roots = cachedOlderWebRoots(DIST, () => now)
    const first = roots()
    write(path.join(VERSIONS, '0.48.11', 'web', 'assets', 'New-NEW.js'), 'n')
    try {
      expect(roots()).toBe(first)
      now += OLDER_ROOTS_TTL_MS
      expect(roots()[0]).toBe(path.join(VERSIONS, '0.48.11', 'web'))
      // a new build: app/current points elsewhere, the list is read at once
      const kept = roots()
      fs.unlinkSync(path.join(APP, 'current'))
      fs.symlinkSync(path.join('versions', PREV), path.join(APP, 'current'))
      const moved = roots()
      expect(moved).not.toBe(kept)
      expect(moved).toContain(path.join(VERSIONS, CUR, 'web'))
    } finally {
      fs.rmSync(path.join(VERSIONS, '0.48.11'), { recursive: true, force: true })
      fs.unlinkSync(path.join(APP, 'current'))
      fs.symlinkSync(path.join('versions', CUR), path.join(APP, 'current'))
    }
  })

  test('a build removed between the look and the read: a 404, never a thrown error', () => {
    const gone = path.join(BASE, 'gone-build', 'web')
    write(path.join(gone, 'assets', 'Gone-GONE.js'), 'x')
    // the list names the folder, and prune takes it away right after the file was found
    const r = serveWeb(new Request('http://x/assets/Gone-GONE.js'), {
      dist: DIST, dev: false, devPort: 0,
      older: () => {
        const real = fs.realpathSync(path.join(gone, 'assets', 'Gone-GONE.js'))
        // safeFile resolves it now; remove it before staticResponse stats it, through a stat that fails
        const orig = fs.statSync
        let calls = 0
        ;(fs as { statSync: typeof fs.statSync }).statSync = ((p: fs.PathLike, ...rest: unknown[]) => {
          if (String(p) === real && ++calls > 1) {
            fs.statSync = orig
            throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
          }
          return (orig as (...a: unknown[]) => fs.Stats)(p, ...rest)
        }) as typeof fs.statSync
        return [gone]
      },
    })!
    expect(r.status).toBe(404)
  })
})
