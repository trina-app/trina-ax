// A tab still running the build before a server update loads its lazy parts from the previous build this server keeps
// (server/src/routes/web-static.ts olderWebRoots, olderAsset): every build renames its hashed chunks, and the server
// served only the current build's, so the first file such a tab opened reloaded the whole page
// (docs/AGENTS/plan/20261211-0344-stale-tab-assets.md).
import { beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { olderAsset, olderWebRoots, serveWeb } from '../../server/src/routes/web-static'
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
  fs.symlinkSync(path.join('versions', CUR), path.join(APP, 'current'))
})

describe('older builds\' assets', () => {
  test('the other version folders, newest first; none outside app/versions', () => {
    expect(olderWebRoots(DIST)).toEqual([path.join(VERSIONS, PREV, 'web'), path.join(VERSIONS, OLDEST, 'web')])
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
    for (const p of ['/assets/Half-PART.js', '/assets/Stage-STG.js', '/assets/gone-123.js', '/assets/..%2f..%2f..%2f..%2foutside%2fsecret.txt', '/assets/%2e%2e/sw.js']) {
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
})
