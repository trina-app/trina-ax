// PR 4 evidence: a line written during a tool call of a run that then ends with an error result (--max-turns 1:
// error_max_turns) on the pinned 2.1.333 under the locked flags. Is the line still run (replayed, a second result)?
// Usage: bun spike-error.ts <claude binary> <workdir>
const [bin, dir] = process.argv.slice(2)
const line = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, priority: 'next' })
const p = Bun.spawn([bin!, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--replay-user-messages',
  '--model', 'haiku', '--max-turns', '1', '--setting-sources', '', '--restricted', '--disable-slash-commands', '--permission-mode', 'dontAsk', '--tools', 'Read', '--allowedTools', 'Read', '--no-session-persistence'],
  { cwd: dir, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env: { ...process.env, DISABLE_AUTOUPDATER: '1' } })
const w = (s: string) => { p.stdin.write(s + '\n'); p.stdin.flush() }
w(line('Use the Read tool to read a.txt, then read it again, then say what it says.'))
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
    if (e.type === 'assistant' && !wrote && (e.message?.content ?? []).some((c: any) => c.type === 'tool_use')) { wrote = true; w(line('Also: reply with the word KIWI only.')); log('wrote steer during the tool call') }
    if (e.type === 'user') log('user event', JSON.stringify({ isReplay: e.isReplay, text: JSON.stringify(e.message?.content).slice(0, 120) }))
    if (e.type === 'result') { results++; log('RESULT', results, JSON.stringify({ subtype: e.subtype, is_error: e.is_error, num_turns: e.num_turns, cost: e.total_cost_usd, tail: String(e.result ?? '').slice(-60) })); setTimeout(() => p.stdin.end(), 8000) }
  }
}
log('exit', await p.exited, 'results', results)
await Bun.write(`${dir}/events.jsonl`, events.map((e) => JSON.stringify(e)).join('\n'))
