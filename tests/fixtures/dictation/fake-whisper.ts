#!/usr/bin/env bun
// A stand-in for the Windows app's voice input worker (desktop/native/whisper/main.cpp) for the unit tests: the same
// commands and lines, no whisper. Set as the worker of desktop/src/main/whisper-dictation.ts.
//   probe                                             {"event":"probe","cpu":true}
//   serve --model <file> --language xx --threads n    ready, then per request "<samples> <guess>\n" + samples: a line
//                                                     {"event":"text","text":"final 1.5s"|"guess 1.2s","p":0.9,"ms":5}
// FAKE_WHISPER (comma list): no-cpu (probe says false); crash (exits at its first request, every time); crash-once
// (the first worker of FAKE_WHISPER_DIR exits at its first request); unsure (p 0.1); slow (ms says it took twice the
// sound's length). FAKE_WHISPER_DIR: each request is noted there (req-<n>.json: guess, seconds), and the pid of each
// serve (serve-<pid>), for the tests.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const mode = new Set((process.env.FAKE_WHISPER ?? '').split(',').filter(Boolean))
const dir = process.env.FAKE_WHISPER_DIR ?? ''
const args = process.argv.slice(2)
const out = (o: Record<string, unknown>) => process.stdout.write(JSON.stringify(o) + '\n')
const arg = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? '' : '' }

if (args[0] === 'probe') {
  out({ event: 'probe', cpu: !mode.has('no-cpu') })
  process.exit(0)
}
if (args[0] !== 'serve') { out({ event: 'error', code: 'usage' }); process.exit(1) }
if (!existsSync(arg('--model'))) { out({ event: 'error', code: 'model' }); process.exit(1) }
if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `serve-${process.pid}`), JSON.stringify(args)) }
const firstWorker = dir ? readdirSync(dir).filter((f) => f.startsWith('serve-')).length === 1 : true
out({ event: 'ready' })

let buf = Buffer.alloc(0)
let want: { n: number; guess: boolean } | null = null
let served = 0
for await (const chunk of Bun.stdin.stream()) {
  buf = Buffer.concat([buf, Buffer.from(chunk as Uint8Array)])
  for (;;) {
    if (!want) {
      const nl = buf.indexOf(10)
      if (nl < 0) break
      const [n, g] = buf.subarray(0, nl).toString('latin1').split(' ').map(Number)
      buf = buf.subarray(nl + 1)
      want = { n: n!, guess: g === 1 }
    }
    if (buf.length < want.n * 2) break
    buf = buf.subarray(want.n * 2)
    const seconds = want.n / 16000
    if (mode.has('crash') || (mode.has('crash-once') && firstWorker)) process.exit(3)
    if (dir) writeFileSync(join(dir, `req-${Date.now()}-${process.pid}-${served}.json`), JSON.stringify({ guess: want.guess, seconds }))
    served++
    out({ event: 'text', text: ` ${want.guess ? 'guess' : 'final'} ${seconds.toFixed(1)}s`, p: mode.has('unsure') ? 0.1 : 0.9, ms: mode.has('slow') ? Math.round(seconds * 2000) : 5 })
    want = null
  }
}
process.exit(0)
