// The release feed Worker and team-server images (scripts/release/worker.js, docs/decisions/20261205-image-without-engines.md):
// images built before 0.38.2 carry Claude Code, which is not ours to hand out. A qcow2 is served only when its object
// says it carries no engine (R2 custom metadata engines=none, publish-qcow2.ts), when its template version is in the
// transition list QCOW2_OPEN, or with a signed URL of the control plane (QCOW2_URL_KEY). The files next to it stay public.
import crypto from 'node:crypto'
import path from 'node:path'
import { describe, expect, test } from 'bun:test'

const worker = (await import(path.join(import.meta.dir, '../../scripts/release/worker.js')) as { default: { fetch(r: Request, e: unknown): Promise<Response> } }).default

const OLD = 'server/0.23.1/teamax-0.23.1-d13-20261129.qcow2'
const OLDER = 'server/0.38.1/teamax-0.38.1-d13-20261204.qcow2'
const CLEAN = 'server/0.38.2/teamax-0.38.2-d13-20261206.qcow2'
const objects: Record<string, { body: string; meta?: Record<string, string> }> = {
  [OLD]: { body: 'old image' },
  [OLDER]: { body: 'older image' },
  [CLEAN]: { body: 'clean image', meta: { engines: 'none' } },
  [`${OLDER}.json`]: { body: '{"v":1}' },
  [`${OLDER}.sha256`]: { body: 'abc' },
  [`${OLDER}.sig`]: { body: 'sig' },
}
const read: string[] = []
const bucket = {
  async head(key: string) { const o = objects[key]; return o ? { customMetadata: o.meta ?? {} } : null },
  async get(key: string) {
    read.push(key)
    const o = objects[key]
    if (!o) return null
    return { body: new Blob([o.body]).stream(), size: o.body.length, httpEtag: '"e"', customMetadata: o.meta ?? {}, writeHttpMetadata() {} }
  },
}
const env = (extra: Record<string, string> = {}) => ({ BUCKET: bucket, ...extra })
const get = (p: string, e: unknown = env(), method = 'GET') => worker.fetch(new Request(`https://updates.trina.app/${p}`, { method }), e)
const sign = (secret: string, key: string, exp: number) => crypto.createHmac('sha256', secret).update(`${key}\n${exp}`).digest('hex')

describe('feed Worker: team-server images', () => {
  test('an image that may carry an engine: 403, its bytes never read; GET and HEAD alike', async () => {
    read.length = 0
    for (const k of [OLD, OLDER]) {
      const r = await get(k)
      expect(r.status).toBe(403)
      expect(await r.text()).toBe('This team-server image is not public.\n')
      expect(r.headers.get('cache-control')).toBe('no-store')
      expect((await get(k, env(), 'HEAD')).status).toBe(403)
    }
    expect(read).toEqual([])
    expect((await get('server/0.38.1/teamax-missing.qcow2')).status).toBe(404)
  })

  test('an image marked engines=none is public and cached as before', async () => {
    const r = await get(CLEAN)
    expect(r.status).toBe(200)
    expect(await r.text()).toBe('clean image')
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
  })

  test('the manifest, checksum and signature next to an old image stay public', async () => {
    for (const s of ['.json', '.sha256', '.sig']) expect((await get(`${OLDER}${s}`)).status).toBe(200)
  })

  test('QCOW2_OPEN: exactly the template versions listed, served but never cached', async () => {
    const e = env({ QCOW2_OPEN: ' 0.23.1-d13-20261129 , 0.0.0-x ' })
    const r = await get(OLD, e)
    expect(r.status).toBe(200)
    expect(await r.text()).toBe('old image')
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect((await get(OLDER, e)).status).toBe(403)
    expect((await get(OLD, env({ QCOW2_OPEN: '0.23.1' }))).status).toBe(403) // a prefix is not a version
    expect((await get(OLD, env({ QCOW2_OPEN: '' }))).status).toBe(403)
  })

  test('a signed URL of the control plane: right key, path and time only', async () => {
    const secret = 'k'.repeat(32)
    const e = env({ QCOW2_URL_KEY: secret })
    const now = Math.floor(Date.now() / 1000)
    const ok = now + 3600
    const r = await get(`${OLDER}?exp=${ok}&sig=${sign(secret, OLDER, ok)}`, e)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    // another image, another secret, an expired or too distant time, a changed time, no key configured
    expect((await get(`${OLD}?exp=${ok}&sig=${sign(secret, OLDER, ok)}`, e)).status).toBe(403)
    expect((await get(`${OLDER}?exp=${ok}&sig=${sign('other', OLDER, ok)}`, e)).status).toBe(403)
    expect((await get(`${OLDER}?exp=${now - 1}&sig=${sign(secret, OLDER, now - 1)}`, e)).status).toBe(403)
    const far = now + 31 * 24 * 3600
    expect((await get(`${OLDER}?exp=${far}&sig=${sign(secret, OLDER, far)}`, e)).status).toBe(403)
    expect((await get(`${OLDER}?exp=${ok + 1}&sig=${sign(secret, OLDER, ok)}`, e)).status).toBe(403)
    expect((await get(`${OLDER}?exp=${ok}&sig=${sign(secret, OLDER, ok)}`, env())).status).toBe(403)
    expect((await get(`${OLDER}?exp=${ok}&sig=nothex`, e)).status).toBe(403)
  })
})

describe('hosting.ts setup: the Worker bindings', () => {
  test('--qcow2-open sets the transition list; without it the deployed one stays; secrets are never sent', async () => {
    const { workerBindings } = await import('../../scripts/release/worker-code')
    const bucket = { type: 'r2_bucket', name: 'BUCKET', bucket_name: 'b' }
    expect(workerBindings('b', ['setup'])).toEqual({ bindings: [bucket], keep_bindings: ['plain_text', 'secret_text'] })
    expect(workerBindings('b', ['--qcow2-open', '0.23.1-d13-20261129, 0.21.0-d13-20261128'])).toEqual({
      bindings: [bucket, { type: 'plain_text', name: 'QCOW2_OPEN', text: '0.23.1-d13-20261129,0.21.0-d13-20261128' }], keep_bindings: ['secret_text'] })
    expect(workerBindings('b', ['--qcow2-open', ''])).toEqual({ bindings: [bucket, { type: 'plain_text', name: 'QCOW2_OPEN', text: '' }], keep_bindings: ['secret_text'] })
    expect(() => workerBindings('b', ['--qcow2-open'])).toThrow('needs a value')
    expect(() => workerBindings('b', ['--qcow2-open', '0.23.1;rm'])).toThrow('not a template version')
  })
})
