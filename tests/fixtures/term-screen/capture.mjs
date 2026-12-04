// Records what a shell sends through mycel-term (desktop/native/term) while a script of lines is typed into it, as the
// desktop app receives it: the byte chunks, unchanged, and a mark after each step. Plain node or bun, no packages:
//   node capture.mjs <mycel-term> <scenario.json> <out.json>
// scenario: { cols, rows, cwd, env: {..}, argv: [shell, ...], steps: [{ name, send, wait }], replace: [[from, to]] }
// `replace` swaps strings of the same length in the recorded bytes (a user name in a path), so the screen's cursor
// moves still fit; a different length is refused.
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
const [helper, scenarioFile, outFile] = process.argv.slice(2)
const sc = JSON.parse(readFileSync(scenarioFile, 'utf8'))
const frame = (t, data) => { const b = Buffer.from(data, 'utf8'); const h = Buffer.alloc(5); h[0] = t.charCodeAt(0); h.writeUInt32BE(b.length, 1); return Buffer.concat([h, b]) }
const env = { ...process.env, ...(sc.env ?? {}) }
for (const [k, v] of Object.entries(sc.env ?? {})) if (v === null) delete env[k]
const p = spawn(helper, ['-cols', String(sc.cols), '-rows', String(sc.rows), '-cwd', sc.cwd, '--', ...sc.argv], { cwd: sc.cwd, env, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
const chunks = []
let buf = Buffer.alloc(0)
p.stdout.on('data', (c) => {
  buf = Buffer.concat([buf, c])
  while (buf.length >= 5) {
    const n = buf.readUInt32BE(1)
    if (buf.length < 5 + n) break
    const type = String.fromCharCode(buf[0])
    const data = buf.subarray(5, 5 + n)
    buf = buf.subarray(5 + n)
    if (type === 'o') chunks.push(Buffer.from(data))
  }
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const marks = []
await sleep(sc.startWait ?? 3000)
marks.push({ name: 'start', at: chunks.length })
for (const s of sc.steps) {
  if (s.send) p.stdin.write(frame('d', s.send))
  await sleep(s.wait ?? 1500)
  marks.push({ name: s.name, at: chunks.length })
}
p.stdin.write(frame('c', ''))
p.stdin.end()
await sleep(500)
let out = chunks.map((c) => c.toString('latin1'))
for (const [from, to] of sc.replace ?? []) {
  if (Buffer.byteLength(from) !== Buffer.byteLength(to)) throw new Error('replace keeps the length')
  out = out.map((c) => c.split(Buffer.from(from).toString('latin1')).join(Buffer.from(to).toString('latin1')))
}
writeFileSync(outFile, JSON.stringify({ cols: sc.cols, rows: sc.rows, shell: sc.label, steps: sc.steps.map((s) => ({ name: s.name, send: s.send })), marks, chunks: out.map((c) => Buffer.from(c, 'latin1').toString('base64')) }, null, 1))
console.log(`recorded ${chunks.length} chunks, ${out.reduce((a, c) => a + c.length, 0)} bytes`)
process.exit(0)
