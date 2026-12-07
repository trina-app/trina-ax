// Spike: does Claude Code (pinned 2.1.333) take a stream-json user message with priority "next" written to stdin while a
// tool runs, deliver it at the next tool boundary inside the SAME turn, twice in a row, and replay it?
// Usage: bun spike.ts <claude binary> <workdir>
const [bin, dir] = process.argv.slice(2)
const line = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, priority: 'next' })
const p = Bun.spawn([bin!, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--replay-user-messages',
  '--model', 'haiku', '--max-turns', '12', '--setting-sources', '', '--restricted', '--disable-slash-commands', '--permission-mode', 'dontAsk', '--tools', 'Read', '--allowedTools', 'Read'], { cwd: dir, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env: { ...process.env, DISABLE_AUTOUPDATER: '1' } })
const w = (s: string) => { p.stdin.write(s + '\n'); p.stdin.flush() }
w(line('Use the Read tool to read the file a.txt in the current folder. After that, use the Read tool to read b.txt. Then reply with one short sentence saying what they contain.'))
const events: any[] = []
let steered = 0, results = 0, toolUses = 0
const t0 = Date.now()
const reader = p.stdout.getReader()
let buf = ''
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a)
const timer = setTimeout(() => { log('TIMEOUT'); p.kill() }, 180_000)
while (true) {
  const { value, done } = await reader.read()
  if (done) break
  buf += new TextDecoder().decode(value)
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i); buf = buf.slice(i + 1)
    if (!l.trim()) continue
    let e: any
    try { e = JSON.parse(l) } catch { log('non-json', l.slice(0, 200)); continue }
    events.push(e)
    if (e.type === 'assistant') for (const c of e.message?.content ?? []) {
      if (c.type === 'tool_use') {
        toolUses++
        log('tool_use', JSON.stringify(c.input))
        // during each of the first two tool calls: one steering message
        if (steered < 2) { steered++; const word = steered === 1 ? 'PINEAPPLE' : 'MANGO'; w(line(`Also: end your final reply with the word ${word}.`)); log('wrote steer', word) }
      } else if (c.type === 'text') log('assistant text', JSON.stringify(c.text).slice(0, 300))
    }
    else if (e.type === 'user') {
      const isReplay = e.isReplay ?? e.is_replay
      const content = e.message?.content
      const kinds = Array.isArray(content) ? content.map((c: any) => c.type) : typeof content
      log('user event', JSON.stringify({ isReplay, kinds, text: JSON.stringify(content).slice(0, 400) }))
    }
    else if (e.type === 'result') { results++; log('RESULT', JSON.stringify({ subtype: e.subtype, num_turns: e.num_turns, result: e.result?.slice?.(0, 300) })); if (results >= 1) { setTimeout(() => p.stdin.end(), 1500) } }
    else if (e.type === 'system') log('system', e.subtype)
    else log('event', e.type, JSON.stringify(e).slice(0, 300))
  }
}
clearTimeout(timer)
log('exit', await p.exited, 'results', results, 'toolUses', toolUses)
const err = await new Response(p.stderr).text()
if (err.trim()) log('stderr', err.slice(0, 1000))
await Bun.write(`${dir}/events.jsonl`, events.map((e) => JSON.stringify(e)).join('\n'))
