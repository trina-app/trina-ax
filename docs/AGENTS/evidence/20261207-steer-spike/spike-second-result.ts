// PR 4 evidence: a steer written while the model writes its final text (no tool boundary left) on the pinned 2.1.333,
// under the locked flags: does a second result come, and are its usage numbers the whole process's or that turn's?
// Usage: bun spike-second.ts <claude binary> <workdir>
const [bin, dir] = process.argv.slice(2)
const line = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, priority: 'next' })
const p = Bun.spawn([bin!, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
  '--model', 'haiku', '--max-turns', '6', '--setting-sources', '', '--restricted', '--disable-slash-commands', '--permission-mode', 'dontAsk', '--tools', '', '--no-session-persistence'],
  { cwd: dir, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env: { ...process.env, DISABLE_AUTOUPDATER: '1' } })
const w = (s: string) => { p.stdin.write(s + '\n'); p.stdin.flush() }
w(line('Write a 150-word paragraph about rivers. No tools.'))
const t0 = Date.now(); const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a)
const events: any[] = []
let wrote = false, results = 0, buf = ''
const r = p.stdout.getReader()
setTimeout(() => { log('TIMEOUT'); p.kill() }, 150_000)
while (true) {
  const { value, done } = await r.read(); if (done) break
  buf += new TextDecoder().decode(value)
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!l.trim()) continue
    const e = JSON.parse(l); events.push(e)
    if (e.type === 'stream_event' && e.event?.type === 'content_block_delta' && !wrote) { wrote = true; w(line('Also: after that, write the word KIWI on its own line.')); log('wrote steer while the model writes text') }
    if (e.type === 'user') log('user event', JSON.stringify({ isReplay: e.isReplay, text: JSON.stringify(e.message?.content).slice(0, 120) }))
    if (e.type === 'result') { results++; log('RESULT', results, JSON.stringify({ num_turns: e.num_turns, usage: e.usage, modelUsage: e.modelUsage, cost: e.total_cost_usd, tail: e.result?.slice?.(-60) })); setTimeout(() => p.stdin.end(), 5000) }
  }
}
log('exit', await p.exited, 'results', results)
await Bun.write(`${dir}/events.jsonl`, events.map((e) => JSON.stringify(e)).join('\n'))
