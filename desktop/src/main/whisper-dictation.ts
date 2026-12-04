// Voice input transcribed on this computer where there is no Apple recognizer: the Windows app
// (docs/decisions/20261203-on-device-dictation-windows.md). The worker desktop/native/whisper (whisper.cpp v1.9.5, the
// server's pinned source, built into one static exe beside the app: <app>/mycel-whisper.exe) and one multilingual model
// fetched on first use. This speaks the Swift helper's protocol (desktop/native/dictation/main.swift) in the app's own
// process, so main/dictation.ts (DictationHost), the bridge and the page stay one path: `probe`, `install` and `listen`
// answer with the same JSON lines on stdout and `listen` takes 16 kHz s16le sound on stdin.
// While a recording runs the sound stays in memory: a level meter cuts it into utterances (a pause, or 15 s) and the
// worker, which keeps the model loaded for the recording, gets each one over its stdin and answers with the words. A
// guess (final: false) while the person talks, the final words at each pause, the rest after Stop, then done. Nothing is
// written to disk but the model, nothing is sent anywhere but the one model download (install), nothing is kept after
// the recording. Electron is not imported here (unit tests run this with a fake worker); main.ts passes net.fetch.
import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { keepSpeech, silent, soundOf, UNSURE_FIRST_P } from '@mycel/shared/no-speech'
import { RELEASE_CHANNEL } from '@mycel/shared/release-channel'

/** The model: whisper small, 8-bit, multilingual (one file for every language). Pinned by the Hugging Face commit and
 * its LFS sha256. Measured on a 4-core i5-1135G7 (whisper-cli, 4 threads): 9 s of speech in about 2.3 s with the model
 * load; large-v3-turbo q5_0 took 30 s, base is clearly worse in Korean. */
export const WHISPER_MODEL = {
  file: 'ggml-small-q8_0.bin',
  size: 264_464_607,
  sha256: '49c8fb02b65e6049d5fa6c04f81f53b867b5ec9540406812c643f177317f779f',
  /** our update feed first (the same file, its name carrying the sha256's first 8 hex digits; scripts/release/worker.js
   * models/whisper/), then Hugging Face at the pinned commit: some networks block one or the other */
  urls: [
    `${RELEASE_CHANNEL.feed}/models/whisper/ggml-small-q8_0-49c8fb02.bin`,
    'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q8_0.bin',
  ] as readonly string[],
} as const
export type WhisperModelSpec = { file: string; size: number; sha256: string; urls: readonly string[] }
/** the model's size in MB, as the page says it before the first download */
export const WHISPER_MODEL_MB = Math.round(WHISPER_MODEL.size / 1_000_000)

/** whisper's languages (two or three letters), the app's six among them */
export const WHISPER_LANGUAGES = new Set(('en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur ' +
  'hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu ' +
  'am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su yue').split(' '))

const RATE = 16_000
/** the level meter's step: 100 ms */
const FRAME = 1600
/** a frame is speech when it is above this (dBFS) and within VOICE_RANGE_DB of the utterance's loudest frame */
const VOICE_MIN_DB = -52
const VOICE_RANGE_DB = 28
/** a pause this long after speech ends an utterance (frames) */
const PAUSE_FRAMES = 7
/** an utterance this long is cut at its quietest frame of the last CUT_LOOK_FRAMES (whisper's window stays small) */
export const UTTERANCE_MAX_FRAMES = 150
const CUT_LOOK_FRAMES = 30
/** sound kept before the first speech of an utterance (frames) */
const LEAD_FRAMES = 3
/** a guess at most this often, once the utterance has this much sound (frames) */
const GUESS_EVERY_FRAMES = 12
const GUESS_MIN_FRAMES = 8
/** finals slower than this share of their sound's length: this computer cannot keep up with guesses too, so it makes
 * only the final words (the guesses would make the words after Stop come late) */
export const SLOW_SHARE = 0.8
/** a download that sends nothing for this long is given up (the next tap goes on from where it stopped) */
export const STALL_MS = 120_000
/** DictationHost's limits for this path: the first check reads the model once (264 MB) and the worker loads it, a
 * download takes as long as the line needs (STALL_MS ends a stuck one), and after Stop the utterances still waiting */
export const WHISPER_HOST_LIMITS = { probeTimeoutMs: 60_000, readyTimeoutMs: 60_000, installTimeoutMs: 3 * 60 * 60_000, finishTimeoutMs: 120_000 }

export interface WhisperDeps {
  /** the worker, mycel-whisper(.exe) */
  worker: string
  /** where the model lives (per user: %LOCALAPPDATA%\<app>\models\whisper) */
  modelDir: string
  /** the download (Electron's net.fetch in the app: the system's proxy) */
  fetch: (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>
  /** tests: a small model instead of WHISPER_MODEL */
  model?: WhisperModelSpec
  /** whisper's threads (default: half the logical processors, 2 to 8) */
  threads?: number
  /** tests: the stall time of a download */
  stallMs?: number
  /** tests: more environment for the worker (the fake's settings) */
  testEnv?: Record<string, string>
}

/** Where the worker is: MYCEL_WHISPER_WORKER (tests, a dev run with desktop/native-build/whisper; only when `dev`, an
 * unpackaged app: a packaged app never starts a program the environment names and feeds it the microphone), else beside
 * the Windows app's program. Null elsewhere (the Mac has Apple's recognizer; Linux is not built yet). */
export function whisperWorkerPath(env: NodeJS.ProcessEnv = process.env, execPath = process.execPath, platform = process.platform, dev = false): string | null {
  if (dev && env.MYCEL_WHISPER_WORKER) return env.MYCEL_WHISPER_WORKER
  return platform === 'win32' ? path.win32.join(path.win32.dirname(execPath), 'mycel-whisper.exe') : null
}

/** The model's folder, per user and never roaming: <MYCEL_DESKTOP_USER_DATA>\models\whisper for a test run, else
 * %LOCALAPPDATA%\<the app's data folder>\models\whisper (the app's settings roam in %APPDATA%; 264 MB must not). */
export function whisperModelDir(env: NodeJS.ProcessEnv, appData: string, dataDir: string): string {
  if (env.MYCEL_DESKTOP_USER_DATA) return path.join(env.MYCEL_DESKTOP_USER_DATA, 'models', 'whisper')
  return path.join(env.LOCALAPPDATA || appData, dataDir, 'models', 'whisper')
}

const threadsOf = () => Math.max(2, Math.min(8, Math.floor((os.availableParallelism?.() ?? os.cpus().length) / 2)))

/** what the worker gets as its environment: nothing of the app's (no tokens, no proxies), only what Windows needs */
export function workerEnv(worker: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform): NodeJS.ProcessEnv {
  const dir = (platform === 'win32' ? path.win32 : path).dirname(worker)
  // a dev run or the tests elsewhere (the fake worker is a bun script: PATH finds bun)
  if (platform !== 'win32') return { PATH: env.PATH ?? dir, LANG: 'C.UTF-8' }
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows'
  return { SystemRoot: root, windir: env.windir ?? root, PATH: `${dir};${path.win32.join(root, 'System32')}` }
}

/** a 16 kHz mono 16-bit WAV of these samples, in memory (the non-speech rules read it; nothing is written) */
export function wav(samples: Int16Array): Buffer {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8, 'latin1')
  h.write('fmt ', 12, 'latin1'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36, 'latin1'); h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}

/** the worker's arguments for one recording (the model by its full path: the worker opens it by its wide name) */
export const serveArgs = (o: { model: string; language: string; threads: number }) => ['serve', '--model', o.model, '--language', o.language, '--threads', String(o.threads)]

/** per model file: verified in this app run (size and mtime when its sha256 matched) */
const verified = new Map<string, string>()
/** The download running into a model's .part file now (every language takes the same model and file): a second
 * install while one runs waits for it, never a second writer appending to the same part (review of #1024) */
const downloading = new Map<string, Promise<unknown>>()
/** tests */
export const forgetVerified = () => { verified.clear(); runs.clear() }

function hashInto(h: crypto.Hash, file: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = fs.createReadStream(file)
    const stop = () => s.destroy(new Error('aborted'))
    signal?.addEventListener('abort', stop, { once: true })
    s.on('data', (b) => h.update(b))
    s.on('error', (e) => { signal?.removeEventListener('abort', stop); reject(e) })
    s.on('end', () => { signal?.removeEventListener('abort', stop); resolve() })
  })
}

/** The model is on this computer and whole: its size, and its sha256 once per app run (a bad file is removed). */
export async function modelReady(dir: string, m: WhisperModelSpec, signal?: AbortSignal): Promise<boolean> {
  const f = path.join(dir, m.file)
  let st: fs.Stats
  try { st = fs.statSync(f) } catch { return false }
  if (!st.isFile() || st.size !== m.size) return false
  const key = `${st.size}:${st.mtimeMs}`
  if (verified.get(f) === key) return true
  const h = crypto.createHash('sha256')
  await hashInto(h, f, signal)
  if (h.digest('hex') !== m.sha256) {
    try { fs.rmSync(f, { force: true }) } catch { /* the next download writes it again */ }
    return false
  }
  verified.set(f, key)
  return true
}

/** The worker runs here and this processor can (an antivirus that blocks it, no AVX2): its `probe` line. Once per app
 * run while it says yes; asked again after a no. */
const runs = new Map<string, Promise<boolean>>()
export function workerRuns(worker: string, testEnv?: Record<string, string>): Promise<boolean> {
  let r = runs.get(worker)
  if (!r) {
    r = new Promise<boolean>((resolve) => {
      if (!fs.existsSync(worker)) return resolve(false)
      let c: ChildProcess
      try {
        c = spawn(worker, ['probe'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: { ...workerEnv(worker), ...testEnv }, cwd: path.dirname(worker) })
      } catch { return resolve(false) }
      let out = ''
      const t = setTimeout(() => c.kill(), 15_000)
      c.stdout?.on('data', (b: Buffer) => { out = (out + b.toString('utf8')).slice(-2000) })
      c.on('error', () => { clearTimeout(t); resolve(false) })
      c.on('close', (code) => { clearTimeout(t); resolve(code === 0 && /"cpu":true/.test(out)) })
    })
    runs.set(worker, r)
    void r.then((ok) => { if (!ok && runs.get(worker) === r) runs.delete(worker) })
  }
  return r
}

/** One source of the model into `part`: on from the bytes already there (hashed again first; Range), the whole file
 * when the server does not take the Range. ok: the file is whole and its sha256 matched; failed: try another source
 * (a part with good bytes so far stays for the next one); bad: the whole file came with other bytes (removed). A source
 * that sends nothing for `stallMs` is given up. */
export async function fetchInto(url: string, part: string, m: WhisperModelSpec, fetchFn: WhisperDeps['fetch'], signal: AbortSignal, stallMs: number, progress: (got: number) => void): Promise<'ok' | 'failed' | 'bad'> {
  const ac = new AbortController()
  const stop = () => ac.abort()
  signal.addEventListener('abort', stop, { once: true })
  let stall: NodeJS.Timeout | null = null
  const arm = () => {
    if (stall) clearTimeout(stall)
    stall = setTimeout(stop, stallMs)
  }
  let h = crypto.createHash('sha256')
  let got = 0
  let out: fs.WriteStream | null = null
  try {
    try {
      const st = fs.statSync(part)
      if (st.size > 0 && st.size < m.size) { await hashInto(h, part, ac.signal); got = st.size }
      else fs.rmSync(part, { force: true })
    } catch { /* none yet */ }
    arm()
    const res = await fetchFn(url, { signal: ac.signal, ...(got ? { headers: { Range: `bytes=${got}-` } } : {}) })
    if (!res.ok || !res.body) return 'failed'
    // a reply that is not the bytes asked for (a portal's or a CDN's error page sent with 200, a range from elsewhere):
    // failed before a byte is written, so the part keeps only good bytes (review of #1024)
    const len = Number(res.headers?.get?.('content-length') ?? NaN)
    const range = res.status === 206 ? /^bytes (\d+)-/.exec(res.headers?.get?.('content-range') ?? '') : null
    if (range && Number(range[1]) !== got) return 'failed'
    if (Number.isFinite(len) && len !== (res.status === 206 ? m.size - got : m.size)) return 'failed'
    if (got && res.status !== 206) {
      // the server sent the whole file (no Range): the part is written again from it
      got = 0
      h = crypto.createHash('sha256')
    }
    out = fs.createWriteStream(part, { flags: got ? 'a' : 'w' })
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      arm()
      got += chunk.byteLength
      if (got > m.size) { got = -1; break }
      h.update(chunk)
      if (!out.write(chunk)) await new Promise<void>((r) => out!.once('drain', () => r()))
      progress(got)
    }
    if (got === m.size && h.digest('hex') === m.sha256) return 'ok'
    if (got < 0 || got >= m.size) { got = -1; return 'bad' }
    return 'failed'
  } catch {
    return 'failed'
  } finally {
    if (stall) clearTimeout(stall)
    signal.removeEventListener('abort', stop)
    if (out) {
      const o = out
      await new Promise<void>((r) => { o.end(() => r()) })
    }
    if (got < 0) fs.rmSync(part, { force: true })
  }
}

/** One worker for one recording: the model loaded once, one request at a time. */
class Worker {
  private c: ChildProcess
  private buf = ''
  private waiting: ((l: Record<string, unknown> | null) => void) | null = null
  private gone = false
  readonly ready: Promise<boolean>

  constructor(d: WhisperDeps, model: string, language: string, threads: number) {
    this.c = spawn(d.worker, serveArgs({ model, language, threads }), { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...workerEnv(d.worker), ...d.testEnv }, cwd: path.dirname(d.worker) })
    this.c.stdin?.on('error', () => {})
    this.c.stdout?.on('data', (b: Buffer) => {
      this.buf = (this.buf + b.toString('utf8')).slice(-1_000_000)
      let nl: number
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const s = this.buf.slice(0, nl)
        this.buf = this.buf.slice(nl + 1)
        let o: Record<string, unknown> | null = null
        try { o = JSON.parse(s) } catch { /* not a line of ours */ }
        if (o && typeof o === 'object') this.answer(o)
      }
    })
    const end = () => { this.gone = true; this.answer(null) }
    this.c.on('error', end)
    this.c.on('close', end)
    this.ready = this.next().then((l) => l?.event === 'ready')
  }

  private answer(l: Record<string, unknown> | null) {
    const w = this.waiting
    this.waiting = null
    w?.(l)
  }
  private next(): Promise<Record<string, unknown> | null> {
    if (this.gone) return Promise.resolve(null)
    return new Promise((resolve) => { this.waiting = resolve })
  }

  /** the words of these samples, null when the worker failed or went */
  async run(samples: Int16Array, guess: boolean): Promise<{ text: string; p: number; ms: number } | null> {
    if (this.gone || !this.c.stdin) return null
    const answer = this.next()
    this.c.stdin.write(`${samples.length} ${guess ? 1 : 0}\n`)
    this.c.stdin.write(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength))
    const l = await answer
    if (!l || l.event !== 'text' || typeof l.text !== 'string') return null
    return { text: l.text, p: typeof l.p === 'number' ? l.p : 1, ms: typeof l.ms === 'number' ? l.ms : 0 }
  }

  /** stdin ends: the worker finishes the request it has and exits */
  end() { this.c.stdin?.end() }
  /** now, by its own process handle */
  kill() {
    this.gone = true
    if (this.c.exitCode === null && this.c.signalCode === null) this.c.kill()
    this.answer(null)
  }
}

/** The stand-in for the helper's process: DictationHost spawns this as it spawns the Swift helper. */
export class WhisperProcess extends EventEmitter {
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  readonly stdout = new EventEmitter()
  readonly stdin: Writable
  private abort = new AbortController()
  private onData: (b: Buffer) => void = () => {}
  private onEnd: () => void = () => {}
  private worker: Worker | null = null

  constructor(private readonly d: WhisperDeps, args: readonly string[]) {
    super()
    this.stdin = new Writable({
      write: (chunk: Buffer, _enc, cb) => { this.onData(chunk); cb() },
      final: (cb) => { this.onEnd(); cb() },
    })
    const command = args[0] ?? ''
    const li = args.indexOf('--language')
    const language = li >= 0 ? String(args[li + 1] ?? '').toLowerCase() : ''
    // after the caller attached its listeners
    setImmediate(() => {
      if (this.done()) return
      const run = command === 'probe' ? this.probe(language) : command === 'install' ? this.install(language) : command === 'listen' ? this.listen(language) : Promise.resolve(this.fail('usage'))
      run.catch(() => this.fail('helper'))
    })
  }

  private get model(): WhisperModelSpec { return this.d.model ?? WHISPER_MODEL }
  private done() { return this.exitCode !== null || this.signalCode !== null }
  private emitLine(o: Record<string, unknown>) {
    if (!this.done()) this.stdout.emit('data', Buffer.from(JSON.stringify(o) + '\n', 'utf8'))
  }
  private exit(code: number) {
    if (this.done()) return
    this.exitCode = code
    this.abort.abort()
    this.worker?.end()
    setImmediate(() => { this.emit('exit', code, null); this.emit('close', code, null) })
  }
  private fail(code: string) {
    this.emitLine({ event: 'error', code })
    this.worker?.kill()
    this.exit(1)
  }
  private out(o: Record<string, unknown>) {
    this.emitLine(o)
    this.exit(0)
  }

  /** stop now (cancel, a new recording, the app quits): the worker of this recording goes too, by its own handle */
  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    if (this.done()) return false
    this.signalCode = signal
    this.abort.abort()
    this.worker?.kill()
    this.worker = null
    setImmediate(() => { this.emit('exit', null, signal); this.emit('close', null, signal) })
    return true
  }

  private async probe(language: string) {
    if (!(await workerRuns(this.d.worker, this.d.testEnv))) return this.out({ event: 'probe', available: false })
    if (!WHISPER_LANGUAGES.has(language)) return this.out({ event: 'probe', available: true, supported: false })
    const installed = await modelReady(this.d.modelDir, this.model, this.abort.signal).catch(() => false)
    this.out({ event: 'probe', available: true, supported: true, locale: language, installed })
  }

  private async install(language: string) {
    if (!WHISPER_LANGUAGES.has(language)) return this.fail('unsupported')
    if (!(await workerRuns(this.d.worker, this.d.testEnv))) return this.fail('unavailable')
    const m = this.model
    if (await modelReady(this.d.modelDir, m, this.abort.signal).catch(() => false)) {
      this.emitLine({ event: 'progress', percent: 100 })
      return this.out({ event: 'installed', locale: language })
    }
    fs.mkdirSync(this.d.modelDir, { recursive: true })
    const part = path.join(this.d.modelDir, `${m.file}.part`)
    const file = path.join(this.d.modelDir, m.file)
    // another language's install of the same model is downloading: wait for it, then it may be there already
    for (let running = downloading.get(part); running; running = downloading.get(part)) {
      await running.catch(() => {})
      if (this.done()) return
    }
    // (set before any await, so a second install never starts between this check and the download)
    const run = this.download(language, m, part, file)
    downloading.set(part, run)
    try { await run } finally { if (downloading.get(part) === run) downloading.delete(part) }
  }

  private async download(language: string, m: WhisperModelSpec, part: string, file: string) {
    if (await modelReady(this.d.modelDir, m, this.abort.signal).catch(() => false)) {
      this.emitLine({ event: 'progress', percent: 100 })
      return this.out({ event: 'installed', locale: language })
    }
    // the disk: the model and a margin, else say so before it is half written
    try {
      const have = fs.existsSync(part) ? fs.statSync(part).size : 0
      const s = fs.statfsSync(this.d.modelDir)
      if (s.bavail * s.bsize < m.size - have + 64 * 1024 * 1024) return this.fail('disk')
    } catch { /* unknown: try */ }
    // our own update feed first, then Hugging Face; the same bytes from each (sha256), so a part goes on from either
    let pct = -1
    const progress = (got: number) => {
      const p = Math.floor((got * 100) / m.size)
      if (p !== pct && p < 100) { pct = p; this.emitLine({ event: 'progress', percent: p }) }
    }
    for (const url of m.urls) {
      if (this.done()) break
      const r = await fetchInto(url, part, m, this.d.fetch, this.abort.signal, this.d.stallMs ?? STALL_MS, progress)
      if (this.done()) return
      if (r === 'ok') {
        fs.renameSync(part, file)
        const st = fs.statSync(file)
        verified.set(file, `${st.size}:${st.mtimeMs}`)
        this.emitLine({ event: 'progress', percent: 100 })
        return this.out({ event: 'installed', locale: language })
      }
    }
    this.fail('assets')
  }

  private async listen(language: string) {
    if (!WHISPER_LANGUAGES.has(language)) return this.fail('unsupported')
    if (!(await workerRuns(this.d.worker, this.d.testEnv))) return this.fail('unavailable')
    if (!(await modelReady(this.d.modelDir, this.model, this.abort.signal).catch(() => false))) return this.fail('assets')
    if (this.done()) return
    const threads = this.d.threads ?? threadsOf()
    const model = path.join(this.d.modelDir, this.model.file)
    const open = async (): Promise<Worker | null> => {
      const w = new Worker(this.d, model, language, threads)
      this.worker = w
      if (await w.ready) return w
      w.kill()
      return null
    }
    if (!(await open())) return this.fail('worker')
    if (this.done()) return this.worker?.kill()
    const s = new Segmenter()
    let ended = false
    let busy = false
    let slow = false
    let retried = false
    let carry = Buffer.alloc(0)
    /** one pass, with one new worker when the first one failed (it may have crashed on that sound once) */
    const pass = async (samples: Int16Array, guess: boolean): Promise<string | null> => {
      const audio = wav(samples)
      const sound = soundOf(audio)
      if (silent(sound)) return ''
      let r = this.worker ? await this.worker.run(samples, guess) : null
      if (!r && !this.done() && !retried) {
        retried = true
        this.worker?.kill()
        if (await open()) r = await this.worker!.run(samples, guess)
      }
      if (!r) return guess ? '' : null
      if (!guess && r.ms > (samples.length / RATE) * 1000 * SLOW_SHARE) slow = true
      return keepSpeech({ text: r.text, language, durationSec: samples.length / RATE }, sound, r.p < UNSURE_FIRST_P).text.trim().slice(0, 20_000)
    }
    const pump = () => {
      if (busy || this.done()) return
      const fin = s.finals.shift()
      if (fin) {
        busy = true
        void pass(s.slice(fin.start, fin.end), false).then((text) => {
          busy = false
          if (this.done()) return
          if (text === null) return this.fail('whisper')
          // an empty final still clears the guess on the page
          this.emitLine({ event: 'text', final: true, text })
          pump()
        })
        return
      }
      if (ended) {
        this.emitLine({ event: 'done', seconds: s.length / RATE })
        return this.exit(0)
      }
      const g = slow ? null : s.guessWanted()
      if (g) {
        busy = true
        s.guessed()
        void pass(s.slice(g.start, g.end), true).then((text) => {
          busy = false
          if (this.done()) return
          // a guess for an utterance that was cut meanwhile is old: its final words come next
          if (text && s.current === g.start && !s.finals.length) this.emitLine({ event: 'text', final: false, text })
          pump()
        })
      }
    }
    this.onData = (chunk) => {
      const b = carry.length ? Buffer.concat([carry, chunk]) : chunk
      const whole = b.length & ~1
      carry = Buffer.from(b.subarray(whole))
      if (!whole) return
      const copy = Buffer.from(b.subarray(0, whole))
      s.push(new Int16Array(copy.buffer, copy.byteOffset, whole / 2))
      pump()
    }
    this.onEnd = () => {
      ended = true
      s.end()
      pump()
    }
    this.emitLine({ event: 'ready', locale: language })
  }
}

/** The sound of one recording and where its utterances end: 100 ms levels, a cut after a pause that follows speech or
 * at the quietest point of a long utterance. Sample indexes into the whole recording. */
export class Segmenter {
  private buf = new Int16Array(RATE * 30)
  length = 0
  /** where the utterance now running starts */
  current = 0
  finals: { start: number; end: number }[] = []
  private levels: number[] = []
  private measured = 0
  private peak = -Infinity
  private spoke = false
  private quiet = 0
  private lastGuessFrame = 0

  push(s: Int16Array) {
    if (this.length + s.length > this.buf.length) {
      const n = new Int16Array(Math.max(this.buf.length * 2, this.length + s.length))
      n.set(this.buf.subarray(0, this.length))
      this.buf = n
    }
    this.buf.set(s, this.length)
    this.length += s.length
    while (this.measured + FRAME <= this.length) this.frame()
  }

  slice(start: number, end: number): Int16Array { return this.buf.slice(start, end) }

  private frame() {
    let sq = 0
    for (let i = this.measured; i < this.measured + FRAME; i++) { const x = this.buf[i]!; sq += x * x }
    const db = 20 * Math.log10(Math.max(1, Math.sqrt(sq / FRAME)) / 32768)
    this.levels.push(db)
    this.measured += FRAME
    const f = this.levels.length - 1
    if (db > VOICE_MIN_DB && db > this.peak - VOICE_RANGE_DB) {
      if (!this.spoke) {
        // the first speech: keep a little sound before it, drop the quiet before that
        this.current = Math.max(this.current, (f - LEAD_FRAMES) * FRAME)
        this.lastGuessFrame = f
      }
      this.spoke = true
      this.quiet = 0
      if (db > this.peak) this.peak = db
    } else if (this.spoke) this.quiet++
    if (this.spoke && this.quiet >= PAUSE_FRAMES) return this.cut(this.measured - (this.quiet - 2) * FRAME)
    if (this.spoke && f - Math.floor(this.current / FRAME) >= UTTERANCE_MAX_FRAMES) {
      // the quietest frame of the last 3 s
      let at = f, low = Infinity
      for (let k = Math.max(Math.floor(this.current / FRAME) + 1, f - CUT_LOOK_FRAMES); k <= f; k++) if (this.levels[k]! < low) { low = this.levels[k]!; at = k }
      this.cut(at * FRAME)
    }
  }

  private cut(end: number) {
    if (end > this.current) this.finals.push({ start: this.current, end })
    this.current = end
    this.spoke = false
    this.quiet = 0
    this.peak = -Infinity
  }

  /** the utterance so far, when a guess is due */
  guessWanted(): { start: number; end: number } | null {
    if (!this.spoke) return null
    const f = this.levels.length
    if (f - Math.floor(this.current / FRAME) < GUESS_MIN_FRAMES || f - this.lastGuessFrame < GUESS_EVERY_FRAMES) return null
    return { start: this.current, end: this.length }
  }
  guessed() { this.lastGuessFrame = this.levels.length }

  /** stdin ended: the rest is the last utterance, when it held speech */
  end() {
    if (this.spoke && this.length > this.current) this.finals.push({ start: this.current, end: this.length })
    this.current = this.length
    this.spoke = false
  }
}

/** DictationHost's spawn for whisper: the helper's commands, in this process */
export const whisperSpawn = (d: WhisperDeps) => (_helper: string, args: readonly string[]) => new WhisperProcess(d, args)
