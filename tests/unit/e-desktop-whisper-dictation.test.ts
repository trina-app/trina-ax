// Voice input transcribed on this computer in the Windows app (desktop/src/main/whisper-dictation.ts,
// docs/decisions/20261203-on-device-dictation-windows.md): the Swift helper's protocol answered in the app's process,
// through DictationHost as main.ts wires it. The worker is tests/fixtures/dictation/fake-whisper.ts (the real one's
// commands and lines, no whisper); the model comes from a local server. Checks: where the worker and the model live,
// the worker's environment, a check per language, the model's download (progress, sha256, a bad file, resume, a full
// disk), a recording (utterances cut at pauses, guesses and final words, done after Stop, silence never sent, a worker
// that fails once or always, cancel ends the worker), and that nothing but the model is written.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DesktopDictationEvent } from '@mycel/shared'
import { DictationHost, pcm16 } from '../../desktop/src/main/dictation'
import { forgetVerified, Segmenter, serveArgs, WHISPER_HOST_LIMITS, WHISPER_MODEL, WHISPER_MODEL_MB, whisperModelDir, whisperSpawn, whisperWorkerPath, workerEnv, type WhisperModelSpec } from '../../desktop/src/main/whisper-dictation'
import { PC_MODEL_MB } from '../../web/src/lib/macDictation'

const FAKE = path.join(import.meta.dir, '../fixtures/dictation/fake-whisper.ts')
const MODEL_BYTES = crypto.randomBytes(300_000)
const MODEL: WhisperModelSpec = { file: 'ggml-test.bin', size: MODEL_BYTES.length, sha256: crypto.createHash('sha256').update(MODEL_BYTES).digest('hex'), urls: [] }

let server: ReturnType<typeof Bun.serve>
const seen: { path: string; range: string | null }[] = []
/** the feed's answer (the first source): ok (as `serve` says) | down (404) | bad (wrong bytes) */
let feedMode: 'ok' | 'down' | 'bad' = 'ok'
/** the server's answer: whole | bad (wrong bytes) | cut (part of the file, then nothing) | norange (ignores Range) |
 * page (a portal's short page with 200) */
let serve: 'whole' | 'bad' | 'cut' | 'norange' | 'page' = 'whole'
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const range = req.headers.get('range')
      const p = new URL(req.url).pathname
      seen.push({ path: p, range })
      if (p === '/feed/model.bin' && feedMode === 'down') return new Response('Not found', { status: 404 })
      if (p === '/feed/model.bin' && feedMode === 'bad') return new Response(crypto.randomBytes(MODEL.size))
      if (serve === 'bad') return new Response(crypto.randomBytes(MODEL.size))
      if (serve === 'page') return new Response('<html>Sign in to the Wi-Fi</html>', { headers: { 'content-type': 'text/html' } })
      if (serve === 'cut') {
        return new Response(new ReadableStream({
          // the line goes quiet after 120 000 bytes (the app gives up after stallMs)
          start(c) { c.enqueue(MODEL_BYTES.subarray(0, 120_000)) },
        }))
      }
      const m = range && serve !== 'norange' ? /^bytes=(\d+)-$/.exec(range) : null
      if (m) return new Response(MODEL_BYTES.subarray(Number(m[1])), { status: 206 })
      return new Response(MODEL_BYTES)
    },
  })
  MODEL.urls = [`http://127.0.0.1:${server.port}/feed/model.bin`, `http://127.0.0.1:${server.port}/hf/model.bin`]
})
afterAll(() => server.stop(true))

const dirs: string[] = []
const hosts: DictationHost[] = []
afterEach(() => {
  for (const h of hosts.splice(0)) h.stopAll()
  forgetVerified()
  serve = 'whole'
  feedMode = 'ok'
  seen.length = 0
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

function host(mode = '', o: { model?: boolean; worker?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-dictation-'))
  dirs.push(dir)
  const modelDir = path.join(dir, 'models')
  const log = path.join(dir, 'log')
  if (o.model) { fs.mkdirSync(modelDir, { recursive: true }); fs.writeFileSync(path.join(modelDir, MODEL.file), MODEL_BYTES) }
  const events: DesktopDictationEvent[] = []
  const worker = o.worker ?? FAKE
  const h = new DictationHost({ helper: () => worker, spawn: whisperSpawn({ worker, modelDir, fetch: (u, i) => fetch(u, i), model: MODEL, threads: 2, stallMs: 400, testEnv: { FAKE_WHISPER: mode, FAKE_WHISPER_DIR: log } }), send: (e) => events.push(e), ...WHISPER_HOST_LIMITS })
  hosts.push(h)
  const reqs = () => (fs.existsSync(log) ? fs.readdirSync(log).filter((f) => f.startsWith('req-')).sort().map((f) => JSON.parse(fs.readFileSync(path.join(log, f), 'utf8')) as { guess: boolean; seconds: number }) : [])
  const serves = () => (fs.existsSync(log) ? fs.readdirSync(log).filter((f) => f.startsWith('serve-')).map((f) => Number(f.slice(6))) : [])
  return { h, events, modelDir, reqs, serves }
}

async function until(f: () => boolean, ms = 8000) {
  const end = Date.now() + ms
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out')
    await Bun.sleep(10)
  }
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

/** `seconds` of speech-like sound (a 220 Hz tone whose loudness moves) or of quiet, in the page's ~85 ms pieces */
function feed(h: DictationHost, id: number, seconds: number, speech: boolean) {
  const n = Math.round(seconds * 16000)
  const s = new Float32Array(n)
  if (speech) for (let i = 0; i < n; i++) s[i] = 0.3 * (0.6 + 0.4 * Math.sin((2 * Math.PI * 3 * i) / 16000)) * Math.sin((2 * Math.PI * 220 * i) / 16000)
  for (let i = 0; i < n; i += 1365) h.push(id, s.subarray(i, Math.min(n, i + 1365)))
}
const texts = (events: DesktopDictationEvent[], final: boolean) => events.filter((e) => e.event === 'text' && e.final === final).map((e) => (e as { text: string }).text)

describe('where things are', () => {
  test('the worker beside the Windows app (or MYCEL_WHISPER_WORKER); none on a Mac or Linux', () => {
    expect(whisperWorkerPath({}, 'C:\\Users\\a\\AppData\\Local\\Programs\\Trina AX\\Trina AX.exe', 'win32')).toBe('C:\\Users\\a\\AppData\\Local\\Programs\\Trina AX\\mycel-whisper.exe')
    expect(whisperWorkerPath({}, '/Applications/Trina AX.app/Contents/MacOS/Trina AX', 'darwin')).toBeNull()
    expect(whisperWorkerPath({}, '/opt/Trina AX/trina-ax', 'linux')).toBeNull()
    expect(whisperWorkerPath({ MYCEL_WHISPER_WORKER: '/x/mycel-whisper' }, '/a', 'darwin', true)).toBe('/x/mycel-whisper')
  })
  test('MYCEL_WHISPER_WORKER works only in a dev (unpackaged) run: a packaged app uses the worker beside its program', () => {
    expect(whisperWorkerPath({ MYCEL_WHISPER_WORKER: '/x' }, 'C:\\p\\Trina AX.exe', 'win32', false)).toBe('C:\\p\\mycel-whisper.exe')
    expect(whisperWorkerPath({ MYCEL_WHISPER_WORKER: '/x' }, 'C:\\p\\Trina AX.exe', 'win32')).toBe('C:\\p\\mycel-whisper.exe')
    expect(whisperWorkerPath({ MYCEL_WHISPER_WORKER: '/x' }, '/Applications/Trina AX.app/Contents/MacOS/Trina AX', 'darwin', false)).toBeNull()
    expect(whisperWorkerPath({ MYCEL_WHISPER_WORKER: '/x' }, 'C:\\p\\Trina AX.exe', 'win32', true)).toBe('/x')
  })
  test('the model per user in local (not roaming) app data, or under a test run\'s user data folder', () => {
    expect(whisperModelDir({ LOCALAPPDATA: '/L' }, '/R', 'Team AX')).toBe(path.join('/L', 'Team AX', 'models', 'whisper'))
    expect(whisperModelDir({}, '/R', 'Team AX')).toBe(path.join('/R', 'Team AX', 'models', 'whisper'))
    expect(whisperModelDir({ LOCALAPPDATA: '/L', MYCEL_DESKTOP_USER_DATA: '/qa/ud' }, '/R', 'Team AX')).toBe(path.join('/qa/ud', 'models', 'whisper'))
  })
  test('the worker gets none of the app\'s environment (tokens, proxies), only what Windows needs', () => {
    const env = workerEnv('C:\\app\\mycel-whisper.exe', { SystemRoot: 'C:\\Windows', MYCEL_SECRET: 'x', HTTPS_PROXY: 'http://p', PATH: 'C:\\evil' }, 'win32')
    expect(env).toEqual({ SystemRoot: 'C:\\Windows', windir: 'C:\\Windows', PATH: 'C:\\app;C:\\Windows\\System32' })
    expect(serveArgs({ model: 'C:\\Users\\김\\m.bin', language: 'ko', threads: 4 })).toEqual(['serve', '--model', 'C:\\Users\\김\\m.bin', '--language', 'ko', '--threads', '4'])
  })
  test('the pinned model: our update feed first (its name carries the sha256), Hugging Face after; the size the page says', () => {
    expect(WHISPER_MODEL.urls).toEqual([`https://updates.trina.app/models/whisper/ggml-small-q8_0-${WHISPER_MODEL.sha256.slice(0, 8)}.bin`, expect.stringMatching(/^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/[0-9a-f]{40}\/ggml-small-q8_0\.bin$/)])
    expect(WHISPER_MODEL.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(PC_MODEL_MB).toBe(WHISPER_MODEL_MB)
  })
})

describe('a check per language', () => {
  test('no model yet: needs-model; any of whisper\'s languages; not a language: unsupported', async () => {
    const { h } = host()
    expect(h.version()).toBe(1)
    expect(await h.check('ko')).toEqual({ state: 'needs-model', locale: 'ko' })
    expect(await h.check('id')).toEqual({ state: 'needs-model', locale: 'id' })
    expect(await h.check('xx')).toEqual({ state: 'unsupported' })
  })
  test('a processor without AVX2, or a worker that does not run (an antivirus): unavailable', async () => {
    expect(await host('no-cpu').h.check('ko')).toEqual({ state: 'unavailable' })
    forgetVerified()
    expect(await host('', { worker: '/nonexistent/mycel-whisper' }).h.check('ko')).toEqual({ state: 'unavailable' })
  })
  test('a model with the wrong bytes is removed and fetched again', async () => {
    const { h, modelDir } = host('', { model: true })
    fs.writeFileSync(path.join(modelDir, MODEL.file), crypto.randomBytes(MODEL.size))
    expect(await h.check('en')).toEqual({ state: 'needs-model', locale: 'en' })
    expect(fs.existsSync(path.join(modelDir, MODEL.file))).toBe(false)
  })
})

describe('the model download', () => {
  test('progress to 100, the file checked and kept; every language is ready after it; no network after', async () => {
    const { h, modelDir } = host()
    expect(await h.check('en')).toEqual({ state: 'needs-model', locale: 'en' })
    const p: number[] = []
    expect(await h.install('ko', (x) => p.push(x))).toBe('installed')
    expect(p.at(-1)).toBe(100)
    expect(p).toEqual([...p].sort((a, b) => a - b))
    expect(fs.readdirSync(modelDir)).toEqual([MODEL.file])
    expect(await h.check('en')).toEqual({ state: 'ready', locale: 'en' })
    const n = seen.length
    expect(await h.install('ja')).toBe('installed')
    expect(seen.length).toBe(n)
  })
  test('the feed first; when it is down or sends other bytes, Hugging Face (the same sha256 check)', async () => {
    const a = host()
    expect(await a.h.install('ko')).toBe('installed')
    expect(seen.map((x) => x.path)).toEqual(['/feed/model.bin'])
    for (const f of ['down', 'bad'] as const) {
      forgetVerified()
      seen.length = 0
      feedMode = f
      const b = host()
      expect(await b.h.install('ko')).toBe('installed')
      expect(seen.map((x) => x.path)).toEqual(['/feed/model.bin', '/hf/model.bin'])
      expect(fs.readFileSync(path.join(b.modelDir, MODEL.file)).equals(MODEL_BYTES)).toBe(true)
    }
  })
  test('wrong bytes: failed, nothing kept', async () => {
    serve = 'bad'
    const { h, modelDir } = host()
    expect(await h.install('ko')).toBe('failed')
    expect(fs.readdirSync(modelDir)).toEqual([])
  })
  test('a line that drops: failed; the next tap goes on from where it stopped (Range)', async () => {
    serve = 'cut'
    const { h, modelDir } = host()
    expect(await h.install('ko')).toBe('failed')
    expect(fs.statSync(path.join(modelDir, `${MODEL.file}.part`)).size).toBe(120_000)
    serve = 'whole'
    expect(await h.install('ko')).toBe('installed')
    expect(seen.at(-1)!.range).toBe('bytes=120000-')
    expect(fs.readFileSync(path.join(modelDir, MODEL.file)).equals(MODEL_BYTES)).toBe(true)
  })
  test('a short page sent with 200 (a Wi-Fi portal): failed, and the part keeps only the good bytes', async () => {
    serve = 'cut'
    const { h, modelDir } = host()
    expect(await h.install('ko')).toBe('failed')
    serve = 'page'
    expect(await h.install('ko')).toBe('failed')
    expect(fs.statSync(path.join(modelDir, `${MODEL.file}.part`)).size).toBe(120_000)
    serve = 'whole'
    expect(await h.install('ko')).toBe('installed')
    expect(fs.readFileSync(path.join(modelDir, MODEL.file)).equals(MODEL_BYTES)).toBe(true)
  })
  test('two languages installed at once: one download, both ready', async () => {
    const { h, modelDir } = host()
    expect(await Promise.all([h.install('ko'), h.install('en')])).toEqual(['installed', 'installed'])
    expect(seen.filter((x) => x.path === '/feed/model.bin').length).toBe(1)
    expect(fs.readdirSync(modelDir)).toEqual([MODEL.file])
  })
  test('a server that ignores Range: the download starts over', async () => {
    const { h, modelDir } = host()
    fs.mkdirSync(modelDir, { recursive: true })
    fs.writeFileSync(path.join(modelDir, `${MODEL.file}.part`), MODEL_BYTES.subarray(0, 50_000))
    serve = 'norange'
    expect(await h.install('ko')).toBe('installed')
    expect(fs.readdirSync(modelDir)).toEqual([MODEL.file])
  })
})

describe('a recording', () => {
  test('words at each pause, a guess while the person talks, the rest after Stop, then done', async () => {
    const { h, events, reqs } = host('', { model: true })
    const id = (await h.start('ko'))!
    expect(typeof id).toBe('number')
    feed(h, id, 2.0, true)
    feed(h, id, 1.0, false)
    await until(() => texts(events, true).length === 1)
    feed(h, id, 1.5, true)
    h.stop(id)
    await until(() => events.some((e) => e.event === 'done'))
    expect(texts(events, true)).toEqual(['final 2.2s', 'final 1.8s'])
    expect(texts(events, false).every((t) => t.startsWith('guess'))).toBe(true)
    expect(events.at(-1)).toEqual({ id, event: 'done' })
    expect(reqs().filter((r) => !r.guess).map((r) => r.seconds)).toEqual([2.2, 1.8])
  })
  test('silence goes to no model: done, with no words and no request', async () => {
    const { h, events, reqs } = host('', { model: true })
    const id = (await h.start('en'))!
    feed(h, id, 2, false)
    h.stop(id)
    await until(() => events.some((e) => e.event === 'done'))
    expect(texts(events, true)).toEqual([])
    expect(reqs()).toEqual([])
  })
  test('a long utterance is cut by 15 s so whisper\'s window stays small', () => {
    const s = new Segmenter()
    const n = 16000 * 20
    const x = new Int16Array(n)
    for (let i = 0; i < n; i++) x[i] = Math.round(9000 * Math.sin((2 * Math.PI * 220 * i) / 16000) * (i % 16000 < 12000 ? 1 : 0.3))
    s.push(x)
    expect(s.finals.length).toBeGreaterThanOrEqual(1)
    for (const f of s.finals) expect(f.end - f.start).toBeLessThanOrEqual(16000 * 15.1)
  })
  test('a worker that fails once: a new one redoes the sound; failing again ends the recording with an error', async () => {
    const once = host('crash-once', { model: true })
    const id = (await once.h.start('en'))!
    feed(once.h, id, 1.5, true)
    once.h.stop(id)
    await until(() => once.events.some((e) => e.event === 'done' || e.event === 'error'))
    expect(texts(once.events, true)).toEqual(['final 1.5s'])
    expect(once.serves()).toHaveLength(2)
    const always = host('crash', { model: true })
    const id2 = (await always.h.start('en'))!
    feed(always.h, id2, 1.5, true)
    always.h.stop(id2)
    await until(() => always.events.some((e) => e.event === 'error'))
    expect(always.events.at(-1)).toEqual({ id: id2, event: 'error', code: 'whisper' })
  })
  test('a computer that cannot keep up makes only the final words (no guesses after a slow one)', async () => {
    const { h, events, reqs } = host('slow', { model: true })
    const id = (await h.start('en'))!
    feed(h, id, 1.5, true)
    feed(h, id, 1.0, false)
    await until(() => texts(events, true).length === 1)
    const before = reqs().length
    feed(h, id, 4, true)
    h.stop(id)
    await until(() => events.some((e) => e.event === 'done'))
    expect(reqs().slice(before).every((r) => !r.guess)).toBe(true)
  })
  test('cancel: nothing more comes, the worker process ends', async () => {
    const { h, events, serves } = host('', { model: true })
    const id = (await h.start('en'))!
    feed(h, id, 1, true)
    await until(() => serves().length === 1)
    const pid = serves()[0]!
    h.cancel(id)
    await until(() => !alive(pid))
    const n = events.length
    await Bun.sleep(100)
    expect(events.length).toBe(n)
  })
  test('no model: the recording does not start (the page uses the team server or says so)', async () => {
    const { h } = host()
    expect(await h.start('en')).toBeNull()
  })
  test('nothing but the model is written: no sound, no words on disk', async () => {
    const { h, events, modelDir } = host('', { model: true })
    const id = (await h.start('en'))!
    feed(h, id, 1.5, true)
    h.stop(id)
    await until(() => events.some((e) => e.event === 'done'))
    expect(fs.readdirSync(modelDir)).toEqual([MODEL.file])
  })
})

test('the page\'s samples reach the worker as 16-bit sound (the same pcm16 as the Mac helper)', () => {
  expect(pcm16(new Float32Array([0.5])).readInt16LE(0)).toBe(16384)
})
