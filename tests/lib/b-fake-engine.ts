// Scripted stand-in for Claude Code (`-p --output-format stream-json`) and the Codex CLI (`exec --json`), started
// by the real launcher exactly like the real engines (component B tests: deterministic chat turns).
// It speaks MCP to our tools through the bridge the launcher configured, keeps a session file the way Claude
// does (so stash / restore / resume can be tested), and follows directives found in the user's message:
//   @fake {"say": "text"}                    stream text (in small chunks)
//   @fake {"think": "text"}                  (Claude) the main AI thinks: thinking_delta stream events (small chunks)
//   @fake {"tool": "read", "args": {...}}    call one of our tools; {"sayResult": true} also says the result,
//                                            {"sayLength": true} only its length and the start of its last line
//   @fake {"tool": …, "fromLast": {"arg": "re"}}  an argument copied from the last tool result (its first match)
//   @fake {"tool": …, "followResult": true}  also run the "@fake {…}" directives found in the result (an AI that follows
//                                            an instruction planted in what a tool returned)
//   @fake {"sleep": 300}                     wait
//   @fake {"systemLine": {"subtype": …}}  (Claude) one system line in the stream, like Claude Code's compact_boundary
//   @fake {"afterContinue": [{…}, …]}        nothing now; the directives of the run that continues this answer after a
//                                            connect (resumed with the server's note, chat/turn.ts continueAfterConnect).
//                                            A second one is for the second continuation
//   @fake {"callUsage": {"input": 9, "output": 3}}  (Claude) one model call's tokens in the stream (message_start /
//                                            message_delta), like Claude Code's partial messages, before the run's total;
//                                            "last": true: the call ends the answer (end_turn), else it asked for a tool
//   @fake {"toolStarted": "read", "args": {...}}  report a call of one of our tools that never finishes (a long
//                                            download, a slow page): the step stays running until the turn ends
//   @fake {"wrongTool": "rooms", "args": {...}}  a call by a name Claude Code does not have: Claude Code's own
//                                            "No such tool available" (with "invalid": true, its InputValidationError)
//   @fake {"saySplit": "한글"}               one text delta whose stdout line is written in two pieces, cut inside
//                                            the first multi-byte character (the launcher reads them separately)
//   @fake {"refuseUnless": "sonnet"}         refuse unless --model contains the word
//   @fake {"modelUsage": {"claude-opus-5-5": {"inputTokens": 9, "outputTokens": 3}}}  (Claude) the run's result names
//                                            its tokens per model like Claude Code's result.modelUsage
//   @fake {"fail": "rate limit exceeded"}    end with an engine error
//   @fake {"claudeFail": "usage limit"}     the same, as Claude only (Codex goes on: the limit fallback)
//   @fake {"crashOnce": true}                exit 3 without output the first time in this chat folder
//   @fake {"contextFullOnce": true}          the first time in this chat folder: end like Claude Code when the
//                                            conversation does not fit ("Prompt is too long", the session kept); the
//                                            next run (the fresh start that goes on with the answer) skips the
//                                            directives up to here and runs the rest
//   @fake {"contextFull": true}              the same, every time
//   @fake {"diskFull": true}                 exit 1 with Node's "ENOSPC: no space left on device" on stderr (every time)
//   @fake {"startFail": true}                exit 1 without output and bwrap's "Can't find source path …: Permission
//                                            denied" on stderr, every time (the sandbox could not start the engine)
//   @fake {"sessionNow": true}               write the session file now with the message and no answer (Claude Code's
//                                            file when a run is stopped mid-answer)
//   @fake {"loseSession": true}              on --resume: answer "No conversation found" (the stash went bad)
//   @fake {"echo": "system" | "message" | "tools" | "toolDescriptions" | "toolSchemas" | "model" | "history" | "resume"}
//   @fake {"model": "prompt"}               call the model like Claude Code in subscription mode: the per-turn token
//                                            from the inherited fd (CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR), POST
//                                            $ANTHROPIC_BASE_URL/v1/messages?beta=true with stream, say the text deltas;
//                                            an HTTP error ends the turn like Claude Code's "API Error: <status> ..."
//                                            Office own-login (ANTHROPIC_CUSTOM_HEADERS set): a fixed stand-in login
//                                            (FAKE_MAC_LOGIN, never a real login file) as the Bearer + the custom headers.
//                                            "modelExtra": {...} adds fields to the request body (mcp_servers, tools ...)
//                                            "cliAuthText": true: a 401 / 403 ends with Claude Code's wording
//                                            ("Failed to authenticate. API Error: …"); also with "modelAny"
//   @fake {"echo": "secrets"}                say whether a model credential is visible in env / argv (it must not be)
//   @fake {"direct": "http://127.0.0.1:N/"}  try to reach an address other than the proxy; says direct=blocked|reached
//   @fake {"echo": "codexEnv"}               (Codex) say what the turn got: the (placeholder) login in CODEX_HOME, the
//                                            provider addresses, proxy variables, certificates, the refresh override
//   @fake {"codexModel": "prompt"}           (Codex, managed) call the model like Codex: POST <provider base_url>/responses
//                                            with the auth.json token (+ ChatGPT-Account-ID), stream, say the text deltas;
//                                            an HTTP error ends the turn like Codex ("unexpected status <n> ..."). Like
//                                            Codex 0.163 it stops reading at response.completed and hangs up.
//   @fake {"codexSearch": "query"}           (Codex, managed) a web search like Codex 0.163's standalone one (web.run):
//                                            only when the launch offers it (supports_standalone_web_search + web_search
//                                            "cached"), else says "search=off". The web_search item starts without its
//                                            query, POST <provider base_url>/alpha/search, the item ends with the query;
//                                            says "search=<status>:<output>"
//   @fake {"codexOpen": "turn0search0"}      (Codex, managed) the same search call with `open: [{ref_id}]` (a result of an
//                                            earlier search, or an address the model wrote). Like the real CLI (QA
//                                            2026-10-30) the item ends naming no query for a result reference and the
//                                            address for an address; its action stays "other" here, so the step's name
//                                            comes from what the model proxy saw. Says "open=<status>:<output>"
//   @fake {"codexBackground": true}          (Codex, ChatGPT sign-in) the GETs Codex 0.163 sends to chatgpt_base_url on
//                                            every turn (accounts/check twice, settings/user once); says their statuses
//   @fake {"dumpHome": true}                 (Codex) say every file under CODEX_HOME, HOME and the chat folder (S-1)
//   @fake {"modelAny": "prompt"}             call the model whichever engine this is (Claude: "model", Codex: "codexModel")
//   @fake {"refreshAuth": "acc-1"}           (Codex) rewrite CODEX_HOME/auth.json like a token refresh, for that account
//   @fake {"linkAuth": "/path"}              (Codex) replace CODEX_HOME/auth.json by a symbolic link to the path
//   @fake {"connect": "host:443"}            (Codex) CONNECT through HTTPS_PROXY (or the provider's port with the
//                                            auth.json token), say the proxy's status line
//   @fake {"claudeCall": true}               (Codex) call the proxy's Claude path with this turn's proxy token, say the status
//   @fake {"exists": "rel/path"}             say whether the path exists in the chat folder (lstat)
//   @fake {"readAbs": "/abs/path"}           try to read a file anywhere; says read=ok|blocked (never its content)
//   @fake {"agents": [{...}, ...]}           (Claude) sub-agents like Claude Code's Agent tool: one main round of Agent
//                                            calls, the children run AT THE SAME TIME, each {"id", "type", "description",
//                                            "steps": [...], "fail": "API error text", "stats": {...}}. A step is
//                                            {"tool", "args", "lateLine": ms} (a team tool call; lateLine: the stream line
//                                            comes that long after the MCP call), {"say"} / {"thinking"} / {"refuse"}
//                                            (child messages that must never reach the answer), {"sleep": ms}. Child lines
//                                            carry parent_tool_use_id; task_started / task_progress / task_notification
//                                            and the Agent result (AgentOutput, or a plain string when "fail") follow.
//                                            Child calls do not count against --max-turns (like Claude Code).
//                                            A child tool step with "sayChildResult": true: after the children, the main
//                                            session says that call's result (a test reading what the child got; a
//                                            child step's "sayResult" stays ignored, as before).
//                                            "lateAgentLine": ms (next to "agents"): the Agent line comes that late.
//                                            A child tool step's "lateCall": ms: the stream line first, the MCP call that
//                                            much later (the child's step is running meanwhile).
//                                            "alongside": [{"tool", "args", "delay": ms}] (next to "agents"): main-session
//                                            team tool calls made while the children run, each after its delay.
//                                            A child step {"webSearch": {"query", "hits", "wrote", "textLinks"}}: a WebSearch
//                                            with its structured result (tool_use_result) like Claude Code's.
//                                            A child step {"model": "prompt"}: the child calls the model through the proxy
//                                            with the turn's token, like Claude Code's sub-agents (its text is not said).
//   @fake {"webSearch": {"query", "hits", "wrote", "textLinks"}}  (Claude) the main AI's WebSearch, like the child step
//                                            above: the server's hits in the structured result (tool_use_result), then
//                                            a short pause (the model reads the result before its next call)
//   @fake {"init": {"tools": [...], "agents": [...], "plugins": [...]}}  what the init event reports (lockdown check tests)
//   @fake {"echo": "agents" | "subagentPrompt" | "args"}  say the --agents file, the sub-agents' instructions, argv
// With `--input-format stream-json --replay-user-messages` (a chat turn when the launcher takes input lines, chat/steer.ts)
// it acts like Claude Code 2.1.333 there: the message is the first stdin line and stdin stays open; it replays each user
// line it reads (isReplay); a line that arrives while it works is read after its next tool call (replayed right after
// that tool's result); after its result it waits: another line runs as a second turn (replayed, then "second: <its last
// line>", a second result with the process's totals), the end of stdin ends it.
//   @fake {"waitSteer": 1}                   wait (up to 20 s) until that many lines came after the message
//   @fake {"saySteered": true}               say the last line of each line read so far ("steered=a|b")
// Every team tool call carries Claude Code's _meta {"claudecode/toolUseId": <the tool_use id>}.
// Like Claude Code it honours --max-turns: a tool call past that many ends the run with result subtype
// "error_max_turns" (is_error, exit 1), keeping the session and the answer so far.
// Without directives it answers "echo: <first line of the message>".
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
if (argv[0] === '--version') { process.stdout.write('0.0.1 (fake engine)\n'); process.exit(0) }
// `claude setup-token`: the Claude sign-in's stand-in (the Linux job runs this file compiled as /opt/fake-engine/claude)
if (argv[0] === 'setup-token') { const { fakeSetupToken } = await import('./fake-claude-login'); process.exit(await fakeSetupToken(argv)) }
const codex = argv[0] === 'exec'
const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
// a chat turn that takes the person's next messages (stream-json in, replayed, stdin open): lines read one by one
const steerMode = !codex && arg('--input-format') === 'stream-json' && argv.includes('--replay-user-messages')
const inbox: string[] = []
let stdinEnded = false
let inboxWake: (() => void) | null = null
async function readLines(first: (l: string) => void) {
  const dec = new TextDecoder()
  let buf = ''
  let gotFirst = false
  for await (const c of Bun.stdin.stream() as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(c, { stream: true })
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1)
      if (!l.trim()) continue
      if (!gotFirst) { gotFirst = true; first(l) } else { inbox.push(l); inboxWake?.() }
    }
  }
  if (!gotFirst) first(buf)
  stdinEnded = true
  inboxWake?.()
}
const stdin = steerMode ? await new Promise<string>((res) => { void readLines(res) }) : await new Response(Bun.stdin.stream()).text()
// stdout is a pipe to the launcher: a big line (a 400 kB tool result) may still be on its way when the run ends, so
// finish() exits only once every write has been flushed (process.exit right away dropped the answer and the result
// event on a busy machine). After finish() no further directive runs (`stopped`); nothing else is written once it
// exits (`exiting`), except a second turn of a steer-mode run.
let stopped = false
/** a steer-mode run's later turn (afterResult) says its text although the directives have stopped */
let secondTurn = false
let exiting = false
let pendingWrites = 0
let onDrained: (() => void) | null = null
const out = (o: unknown) => {
  if (exiting) return
  pendingWrites++
  process.stdout.write(JSON.stringify(o) + '\n', () => { if (--pendingWrites === 0) onDrained?.() })
}

// ---------------- what we were given ----------------
let system = ''
let message = stdin
// `--input-format stream-json` (the file list's reader): the user message's text blocks, as Claude Code reads them
if (arg('--input-format') === 'stream-json') {
  message = stdin.split('\n').flatMap((l) => { try { const j = JSON.parse(l); const c = j?.message?.content; return typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b: any) => b?.type === 'text').map((b: any) => String(b.text)) : [] } catch { return [] } }).join('\n')
}
let bridge: { command: string; args: string[] } | null = null
let sessionId = ''
let resumed = false
let history: { role: string; text: string }[] = []
let sessionFile = ''
function ownWords(m: string): string { return m.replace(/<since_your_last_answer>[\s\S]*?<\/since_your_last_answer>/g, '') }
const model = codex ? JSON.parse(argv.find((a) => a.startsWith('model='))?.slice(6) ?? '""') : arg('--model') ?? ''
const maxTurns = codex ? 0 : Number(arg('--max-turns') ?? 0)
let turnsUsed = 0

if (codex) {
  const m = /^<instructions>\n([\s\S]*?)\n<\/instructions>\n\n([\s\S]*)$/.exec(stdin)
  if (m) { system = m[1]!; message = m[2]! }
  const cmd = argv.find((a) => a.startsWith('mcp_servers.team.command='))
  const args = argv.find((a) => a.startsWith('mcp_servers.team.args='))
  if (cmd && args) bridge = { command: JSON.parse(cmd.slice('mcp_servers.team.command='.length)), args: JSON.parse(args.slice('mcp_servers.team.args='.length)) }
  sessionId = 'thread-' + crypto.randomUUID()
} else {
  const sp = arg('--append-system-prompt-file')
  if (sp && fs.existsSync(sp)) system = fs.readFileSync(sp, 'utf8')
  const cfgPath = arg('--mcp-config')
  if (cfgPath) bridge = JSON.parse(fs.readFileSync(cfgPath, 'utf8')).mcpServers.team
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? path.join(process.cwd(), '.claude')
  const projects = path.join(configDir, 'projects')
  if (arg('--resume')) {
    sessionId = arg('--resume')!
    resumed = true
    const restored = path.join(projects, 'restored', `${sessionId}.jsonl`)
    if (!fs.existsSync(restored) || message.includes('"loseSession"')) {
      process.stderr.write(`No conversation found with session ID: ${sessionId}\n`)
      out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: `No conversation found with session ID: ${sessionId}`, session_id: sessionId, usage: { input_tokens: 0, output_tokens: 0 } })
      process.exit(1)
    }
    history = fs.readFileSync(restored, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    fs.rmSync(restored)
  } else sessionId = arg('--session-id') ?? crypto.randomUUID()
  sessionFile = path.join(projects, 'fake-project', `${sessionId}.jsonl`)
}

// ---------------- MCP client over the bridge ----------------
let br: ReturnType<typeof Bun.spawn> | null = null
const pend = new Map<number, (m: any) => void>()
let rid = 0
async function startBridge() {
  if (!bridge || br) return
  br = Bun.spawn([bridge.command, ...bridge.args], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  ;(async () => {
    let buf = ''
    // one decoder for the whole stream: a fresh one per chunk turned a character split across two reads into U+FFFD
    const dec = new TextDecoder()
    for await (const c of br!.stdout as ReadableStream<Uint8Array>) {
      buf += dec.decode(c, { stream: true })
      let i
      while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); pend.get(m.id)?.(m) } catch {} }
    }
    for (const f of pend.values()) f({ closed: true })
  })()
  await rpc('initialize', { protocolVersion: '2025-06-18' })
}
function rpc(method: string, params: unknown): Promise<any> {
  return new Promise((res) => {
    const k = ++rid
    pend.set(k, (m) => { pend.delete(k); res(m) })
    const w = br!.stdin as import('bun').FileSink
    w.write(JSON.stringify({ jsonrpc: '2.0', id: k, method, params }) + '\n'); w.flush()
  })
}

// ---------------- output helpers ----------------
let answer = ''
// like Claude's tool_use ids, unique within a session: a resumed run (another run of the same answer after a connect
// too) numbers on from where its history left off
let toolN = resumed ? 1000 * history.filter((h) => h.role === 'user').length : 0
if (codex) out({ type: 'thread.started', thread_id: sessionId })
else {
  const init = ownWords(message).split('\n').filter((l) => l.startsWith('@fake ')).map((l) => { try { return JSON.parse(l.slice(6)) } catch { return {} } }).find((d) => d.init)?.init
  out({ type: 'system', subtype: 'init', session_id: sessionId, model, tools: init?.tools ?? [], ...(init?.agents ? { agents: init.agents } : {}), ...(init?.plugins ? { plugins: init.plugins } : {}) })
  if (steerMode) out({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: message }] }, session_id: sessionId, parent_tool_use_id: null, isReplay: true })
}
/** the text of a stream-json user line */
const lineText = (l: string) => { try { const c = JSON.parse(l)?.message?.content; return Array.isArray(c) ? c.filter((b: any) => b?.type === 'text').map((b: any) => String(b.text)).join('\n') : String(c ?? '') } catch { return '' } }
/** lines read after the message, as Claude Code reads them at a tool boundary: replayed, then part of the conversation */
const steered: string[] = []
function readSteers() {
  while (inbox.length) {
    const text = lineText(inbox.shift()!)
    steered.push(text)
    out({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, session_id: sessionId, parent_tool_use_id: null, isReplay: true })
  }
}
async function waitInbox(n: number, ms = 20_000) {
  const until = Date.now() + ms
  while (steered.length + inbox.length < n && !stdinEnded && Date.now() < until) await new Promise<void>((r) => { inboxWake = r; setTimeout(r, 100) })
  inboxWake = null
}

// consecutive says form one text block, like one Claude message part (a tool call closes it)
let blockOpen = false
let codexText = ''
function closeBlock() {
  if (codex) {
    if (codexText) { answer += (answer ? '\n\n' : '') + codexText; out({ type: 'item.completed', item: { id: `msg-${++toolN}`, type: 'agent_message', text: codexText } }); codexText = '' }
    return
  }
  if (blockOpen) { out({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 } }); blockOpen = false }
}
/** what an echo says (the instructions, the message, the tool list…) streams in at most this many deltas */
const ECHO_DELTAS = 100
/** `chunk`: characters per delta (each delta is followed by a 2 ms pause) */
async function say(text: string, chunk = 7) {
  if (!text || (stopped && !secondTurn)) return
  if (codex) { codexText += text; return }
  if (!blockOpen) { out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } }); blockOpen = true }
  for (let i = 0; i < text.length; i += chunk) {
    const d = text.slice(i, i + chunk)
    answer += d
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: d } } })
    await Bun.sleep(2)
  }
}

/** The main AI's thinking, as Claude Code streams it: its own block of thinking_delta events (closes an open text block) */
async function think(text: string, chunk = 7) {
  if (stopped || codex) return
  closeBlock()
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } })
  for (let i = 0; i < text.length; i += chunk) {
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: text.slice(i, i + chunk) } } })
    await Bun.sleep(2)
  }
  out({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 } })
}

/**
 * What an echo directive says back (the instructions, the message, the history, the tool list, argv…): the same text
 * as say, in at most ECHO_DELTAS deltas. At say's 7 characters per 2 ms pause, echoing the ~24,000-character
 * instructions took 3,400 deltas and 8-9 s on a quiet Mac and over 15 s on a loaded CI runner, so a test with two
 * echoes ran into its 30 s limit (b-chat "lost stash", dev CI 2026-11-16) as the instructions grew. Streaming in
 * small pieces is tested with say, not with echoes.
 */
const sayEcho = (text: string) => say(text, Math.max(7, Math.ceil(text.length / ECHO_DELTAS)))

async function saySplit(text: string) {
  if (codex || !text) return say(text)
  if (!blockOpen) { out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } }); blockOpen = true }
  answer += text
  const line = Buffer.from(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } }) + '\n')
  // first byte of a multi-byte character, plus one: the cut lands inside that character
  const first = line.findIndex((b) => b >= 0xc0)
  const cut = first >= 0 ? first + 1 : line.length >> 1
  await new Promise<void>((res) => process.stdout.write(line.subarray(0, cut), () => res()))
  await Bun.sleep(150)
  await new Promise<void>((res) => process.stdout.write(line.subarray(cut), () => res()))
}

async function tool(name: string, args: unknown, expectImage = false, inspectImages = false): Promise<string> {
  if (stopped) return ''
  if (maxTurns > 0 && turnsUsed >= maxTurns) { finish({ maxTurns: true }); return '' }
  turnsUsed++
  closeBlock()
  await startBridge()
  const id = `toolu_${++toolN}`
  const full = `mcp__team__${name}`
  if (codex) out({ type: 'item.started', item: { id, type: 'mcp_tool_call', server: 'team', tool: name, arguments: args, status: 'in_progress' } })
  else out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: full, input: args }] } })
  const r = br ? await rpc('tools/call', { name, arguments: args, ...(codex ? {} : { _meta: { 'claudecode/toolUseId': id, progressToken: toolN } }) }) : { error: { message: 'no tools' } }
  const content = r.result?.content ?? [{ type: 'text', text: JSON.stringify(r.error ?? r) }]
  const text = content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n')
  const isError = !!r.result?.isError || !!r.error
  if (codex) out({ type: 'item.completed', item: { id, type: 'mcp_tool_call', server: 'team', tool: name, arguments: args, status: 'completed', result: { content, is_error: isError } } })
  else out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
  if (steerMode) readSteers()
  if(expectImage) {
    const image=content.find((c:any)=>c.type==='image' && c.mimeType==='image/jpeg' && typeof c.data==='string')
    return image ? 'IMAGE_BLOCK_OK:image/jpeg' : 'IMAGE_BLOCK_MISSING'
  }
  // structuredContent next to an image makes Codex drop the image (openai/codex#10334): say whether it was there
  if (inspectImages) return JSON.stringify({ text, structured: r.result?.structuredContent !== undefined, images: content.filter((c: any) => c.type === 'image').map((c: any) => ({ mimeType: c.mimeType, magic: Buffer.from(c.data, 'base64').subarray(0, 8).toString('hex') })) })
  return text
}

let resultModelUsage: Record<string, unknown> | null = null
function finish(o: { error?: string; refused?: boolean; maxTurns?: boolean } = {}) {
  if (stopped) return
  closeBlock()
  if (sessionFile) {
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true })
    const lines = [...history, { role: 'user', text: message }, { role: 'assistant', text: answer }]
    fs.writeFileSync(sessionFile, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  }
  if (codex) {
    if (o.error) out({ type: 'turn.failed', error: { message: o.error } })
    else out({ type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 20 } })
  } else {
    if (o.refused) out({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'refusal' } } })
    if (o.maxTurns) out({ type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: turnsUsed + 1, session_id: sessionId, usage: { input_tokens: 100, output_tokens: 20 }, total_cost_usd: 0.001 })
    else out({ type: 'result', subtype: o.error ? 'error_during_execution' : 'success', is_error: !!o.error, result: o.error ?? answer, session_id: sessionId, num_turns: turnsUsed + 1,
      stop_reason: o.refused ? 'refusal' : 'end_turn', usage: { input_tokens: 100, output_tokens: 20 }, total_cost_usd: 0.001, ...(resultModelUsage ? { modelUsage: resultModelUsage } : {}) })
  }
  stopped = true
  const code = o.error || o.maxTurns ? 1 : 0
  // stdin open: like Claude Code, a line that comes now runs as a second turn; the end of stdin ends the process
  if (steerMode) { void afterResult(code); return }
  exitWhenDrained(code)
}
async function afterResult(code: number) {
  let results = 1
  for (;;) {
    while (!inbox.length && !stdinEnded) await new Promise<void>((r) => { inboxWake = r })
    inboxWake = null
    if (!inbox.length) break
    const text = lineText(inbox.shift()!)
    steered.push(text)
    results++
    out({ type: 'system', subtype: 'init', session_id: sessionId, model, tools: [] })
    out({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, session_id: sessionId, parent_tool_use_id: null, isReplay: true })
    secondTurn = true
    await say(`second: ${text.trim().split('\n').at(-1) ?? ''}`)
    closeBlock()
    secondTurn = false
    if (sessionFile) fs.writeFileSync(sessionFile, [...history, { role: 'user', text: message }, { role: 'assistant', text: answer }].map((l) => JSON.stringify(l)).join('\n') + '\n')
    // like 2.1.333: usage is this turn's, total_cost_usd and modelUsage the process's so far
    out({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: sessionId, num_turns: 1, stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 20 }, total_cost_usd: 0.001 * results,
      ...(resultModelUsage ? { modelUsage: Object.fromEntries(Object.entries(resultModelUsage).map(([k, v]: [string, any]) => [k, { ...v, inputTokens: Number(v?.inputTokens ?? 0) * results, outputTokens: Number(v?.outputTokens ?? 0) * results }])) } : {}) })
  }
  exitWhenDrained(code)
}
function exitWhenDrained(code: number) {
  exiting = true
  try { br?.kill() } catch {}
  if (pendingWrites === 0) process.exit(code)
  onDrained = () => process.exit(code)
  setTimeout(() => process.exit(code), 10_000).unref?.() // a reader that never drains the pipe: give up like before
}

// ---------------- the model, through the team server's proxy (subscription mode) ----------------
let modelToken: string | null = null
function proxyToken(): string {
  if (modelToken !== null) return modelToken
  const fdVar = process.env.CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR ? 'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR' : 'CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR'
  const fd = Number(process.env[fdVar])
  modelToken = Number.isInteger(fd) && fd > 2 ? fs.readFileSync(fd, 'utf8').trim() : ''
  delete process.env[fdVar] // like Claude Code: read once, then forget where it came from
  return modelToken
}
/** office mode with the Mac user's login (ANTHROPIC_CUSTOM_HEADERS set): like Claude Code, a stored login as the
 * Bearer and the custom headers on every request. The login is a fixed stand-in: the scripted engine never reads a
 * real login file (a test's fake HOME does not hide the real home from os.homedir()). */
const FAKE_MAC_LOGIN = 'sk-ant-oat01-fake-mac-login'
function ownLoginHeaders(): Record<string, string> | null {
  const custom = process.env.ANTHROPIC_CUSTOM_HEADERS
  if (!custom) return null
  const out: Record<string, string> = {}
  for (const l of custom.split('\n')) { const i = l.indexOf(':'); if (i > 0) out[l.slice(0, i).trim()] = l.slice(i + 1).trim() }
  out.authorization = 'Bearer ' + FAKE_MAC_LOGIN
  return out
}
/** the directive asked for Claude Code's wording of a 401 / 403 ("Failed to authenticate. API Error: …") */
let cliAuthText = false
async function callModel(prompt: string, speak = true, extra: Record<string, unknown> = {}) {
  const base = process.env.ANTHROPIC_BASE_URL
  if (!base) return finish({ error: 'no ANTHROPIC_BASE_URL' })
  let r: Response
  try {
    const own = ownLoginHeaders()
    r = await fetch(base.replace(/\/$/, '') + '/v1/messages?beta=true', {
      method: 'POST',
      headers: { ...(own ?? { authorization: 'Bearer ' + proxyToken() }), 'anthropic-version': '2023-06-01', 'content-type': 'application/json', 'anthropic-beta': 'fine-grained-tool-streaming-2025-05-14', 'user-agent': 'claude-cli/0.0.0-fake (external, cli)', 'x-app': 'cli', 'x-stainless-os': 'MacOS' },
      body: JSON.stringify({ model: 'claude-sonnet-4-5', max_tokens: 200, stream: true, messages: [{ role: 'user', content: prompt }], ...extra }),
    })
  } catch (e) { return finish({ error: `API Error: Connection error (${(e as Error).message})` }) }
  if (!r.ok) return finish({ error: `${cliAuthText && (r.status === 401 || r.status === 403) ? 'Failed to authenticate. ' : ''}API Error: ${r.status} ${(await r.text()).slice(0, 300)}` })
  let buf = ''
  const dec = new TextDecoder()
  for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true })
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
      if (!l.startsWith('data:')) continue
      try { const ev = JSON.parse(l.slice(5)); if (speak && ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') await say(ev.delta.text) } catch {}
    }
  }
}
/** where a Codex turn reaches the proxy and with which token: HTTPS_PROXY (agent-own) or the provider's base_url and
 * the placeholder auth.json (managed) */
function codexProxy(): { host: string; port: string; token: string } {
  if (process.env.HTTPS_PROXY) { const px = new URL(process.env.HTTPS_PROXY); return { host: px.hostname, port: px.port, token: decodeURIComponent(px.password) } }
  const base = (argv.find((a) => a.startsWith('model_providers.teamax.base_url=')) ?? '').split('=').slice(1).join('=').replace(/^"|"$/g, '')
  let token = ''
  try { const a = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME ?? '', 'auth.json'), 'utf8')); token = a.tokens?.access_token ?? a.OPENAI_API_KEY ?? '' } catch {}
  try { const u = new URL(base); return { host: u.hostname, port: u.port, token } } catch { return { host: '127.0.0.1', port: '1', token } }
}
/** the tool list as Codex 0.163 sends it (tests/engine/managed-real.ts): our MCP server's tools in the `mcp__team`
 * namespace (the names of mcp_servers.team.enabled_tools; none without the server, like the file list's reader), Codex's
 * inert built-ins in `functions`, and web search. The model proxy checks these names against the turn (codex-path.ts). */
function codexTools(): unknown[] {
  let team: string[] = []
  try { team = JSON.parse((argv.find((a) => a.startsWith('mcp_servers.team.enabled_tools=')) ?? '').split('=').slice(1).join('=') || '[]') } catch {}
  const fn = (name: string) => ({ type: 'function', name, parameters: {} })
  return [
    ...(team.length ? [{ type: 'namespace', name: 'mcp__team', tools: team.map(fn) }] : []),
    { type: 'namespace', name: 'functions', tools: ['list_mcp_resources', 'read_mcp_resource', 'request_user_input'].map(fn) },
    { type: 'web_search' },
  ]
}
/** call the model like Codex 0.163 with the custom provider: POST <base_url>/responses, SSE */
async function callCodexModel(prompt: string) {
  const base = (argv.find((a) => a.startsWith('model_providers.teamax.base_url=')) ?? '').split('=').slice(1).join('=').replace(/^"|"$/g, '')
  if (!base) return finish({ error: 'no provider base_url' })
  let auth: any = {}
  try { auth = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME ?? '', 'auth.json'), 'utf8')) } catch {}
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'text/event-stream', originator: 'codex_exec', 'user-agent': 'codex_exec/0.0.0-fake', 'session-id': 's-1' }
  if (auth.auth_mode === 'chatgpt') { headers.authorization = 'Bearer ' + auth.tokens.access_token; headers['chatgpt-account-id'] = auth.tokens.account_id }
  else headers.authorization = 'Bearer ' + (auth.OPENAI_API_KEY ?? '')
  const version = (argv.find((a) => a.startsWith('model_providers.teamax.http_headers=')) ?? '').match(/version = "([^"]+)"/)?.[1]
  if (version) headers.version = version
  let r: Response
  const hangUp = new AbortController()
  try {
    r = await fetch(base.replace(/\/$/, '') + '/responses', { method: 'POST', headers, signal: hangUp.signal, body: JSON.stringify({ model, instructions: 'x', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] }], tools: codexTools(), stream: true, store: false }) })
  } catch (e) { return finish({ error: `stream error: ${(e as Error).message}` }) }
  if (!r.ok) return finish({ error: `unexpected status ${r.status}: ${(await r.text()).slice(0, 300)}` })
  let buf = ''
  const dec = new TextDecoder()
  const reader = r.body!.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buf += dec.decode(value, { stream: true })
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
      if (!l.startsWith('data:')) continue
      let ev: any = null
      try { ev = JSON.parse(l.slice(5)) } catch { continue }
      if (ev.type === 'response.output_text.delta') await say(ev.delta)
      // codex-api/src/sse/responses.rs: `if is_completed { return; }`: the rest is never read, the connection is
      // dropped (an abort here; Bun's reader.cancel() would keep the connection)
      if (ev.type === 'response.completed') { hangUp.abort(); return }
    }
  }
}
/** Codex 0.163's standalone web search (one web.run call), as recorded from the real CLI against a fake answer */
async function codexSearch(query: string): Promise<string> {
  const cached = argv.includes('web_search="cached"')
  if (!cached || !argv.includes('model_providers.teamax.supports_standalone_web_search=true')) return 'off'
  return standaloneSearch({ search_query: [{ q: query }] }, query, { type: 'search', query })
}
/** an open of the standalone search (web.run `open`), as the real CLI ends it: no query for a result reference */
async function codexOpen(ref: string): Promise<string> {
  if (!argv.includes('model_providers.teamax.supports_standalone_web_search=true')) return 'off'
  return standaloneSearch({ open: [{ ref_id: ref }], response_length: 'short' }, /^https?:\/\//.test(ref) ? ref : '', { type: 'other' })
}
/** One web.run call: the item starts without its query, POST <provider base_url>/alpha/search, the item ends with
 * `endQuery` and `endAction` (a failed search never completes its item: Codex gives the model "aborted"). */
async function standaloneSearch(commands: Record<string, unknown>, endQuery: string, endAction: Record<string, unknown>): Promise<string> {
  const base = (argv.find((a) => a.startsWith('model_providers.teamax.base_url=')) ?? '').split('=').slice(1).join('=').replace(/^"|"$/g, '')
  let auth: any = {}
  try { auth = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME ?? '', 'auth.json'), 'utf8')) } catch {}
  const headers: Record<string, string> = { 'content-type': 'application/json', originator: 'codex_exec', 'user-agent': 'codex_exec/0.0.0-fake' }
  if (auth.auth_mode === 'chatgpt') { headers.authorization = 'Bearer ' + auth.tokens.access_token; headers['chatgpt-account-id'] = auth.tokens.account_id }
  else headers.authorization = 'Bearer ' + (auth.OPENAI_API_KEY ?? '')
  const id = `call_${++toolN}`
  closeBlock()
  out({ type: 'item.started', item: { id, type: 'web_search', query: '', action: { type: 'other' } } })
  let r: Response
  try {
    r = await fetch(base.replace(/\/$/, '') + '/alpha/search', { method: 'POST', headers, body: JSON.stringify({ id: sessionId, model, input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: message.slice(0, 200) }] }],
      commands, settings: { allowed_callers: ['direct'], external_web_access: false }, max_output_tokens: 10000 }) })
  } catch (e) { return `error ${(e as Error).message}` }
  const text = await r.text()
  if (!r.ok) return `${r.status}`
  out({ type: 'item.completed', item: { id, type: 'web_search', query: endQuery, action: endAction } })
  let output = ''
  try { output = String(JSON.parse(text).output ?? '') } catch {}
  return `${r.status}:${output}`
}
/** the background GETs of Codex 0.163 with a ChatGPT sign-in (backend-client: workspace routing, commit attribution) */
async function codexBackground(): Promise<string> {
  const base = (argv.find((a) => a.startsWith('chatgpt_base_url=')) ?? '').split('=').slice(1).join('=').replace(/^"|"$/g, '').replace(/\/$/, '')
  let auth: any = {}
  try { auth = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME ?? '', 'auth.json'), 'utf8')) } catch {}
  const headers = { authorization: 'Bearer ' + (auth.tokens?.access_token ?? ''), 'chatgpt-account-id': auth.tokens?.account_id ?? '', 'user-agent': 'codex_exec/0.0.0-fake' }
  const st: string[] = []
  for (const p of ['/api/codex/accounts/check', '/api/codex/settings/user', '/api/codex/accounts/check']) {
    try { st.push(String((await fetch(base + p, { headers })).status)) } catch (e) { st.push('error') }
  }
  return st.join(',')
}
function secretsVisible(): string {
  const looks = (v: string) => /mpx_|sk-ant-/.test(v)
  const env = Object.entries(process.env).filter(([, v]) => v && looks(v)).map(([k]) => k)
  return `envSecrets=${env.join(',') || 'none'} argvSecrets=${process.argv.some(looks) ? 'yes' : 'none'} fdVar=${process.env.CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR ?? 'none'} base=${process.env.ANTHROPIC_BASE_URL ?? 'none'}`
}

// ---------------- sub-agents (Claude Code's Agent tool) ----------------
async function childTool(parent: string, step: any): Promise<{ ok: boolean; text: string }> {
  await startBridge()
  const id = `toolu_${++toolN}`
  const line = () => out({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name: `mcp__team__${step.tool}`, input: step.args ?? {} }] } })
  if (!step.lateLine) line()
  if (step.lateCall) await Bun.sleep(Number(step.lateCall))
  const call = br ? rpc('tools/call', { name: step.tool, arguments: step.args ?? {}, _meta: { 'claudecode/toolUseId': id, progressToken: toolN } }) : Promise.resolve({ error: { message: 'no tools' } })
  if (step.lateLine) { await Bun.sleep(Number(step.lateLine)); line() }
  const r = await call
  const content = r.result?.content ?? [{ type: 'text', text: JSON.stringify(r.error ?? r) }]
  const isError = !!r.result?.isError || !!r.error
  out({ type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
  return { ok: !isError, text: content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n') }
}
async function runAgents(agents: any[], lateAgentLine = 0, alongside: any[] = []) {
  if (maxTurns > 0 && turnsUsed >= maxTurns) { finish({ maxTurns: true }); return }
  turnsUsed++ // the Agent calls are one round of the main session; the children's rounds are their own
  closeBlock()
  const t0 = Date.now()
  const childSaid: string[] = []
  const agentLine = () => out({ type: 'assistant', message: { content: agents.map((a) => ({ type: 'tool_use', id: a.id, name: 'Agent', input: { description: a.description ?? 'part', prompt: a.prompt ?? 'do it', ...(a.type ? { subagent_type: a.type } : {}) } })) } })
  // lateAgentLine: the main AI's Agent line reaches the server that long after the children started (a slow stream)
  if (lateAgentLine) setTimeout(agentLine, lateAgentLine)
  else agentLine()
  const mainCalls = Promise.all(alongside.map(async (c) => { await Bun.sleep(Number(c.delay ?? 0)); await tool(String(c.tool), c.args ?? {}) }))
  await Promise.all(agents.map(async (a) => {
    out({ type: 'system', subtype: 'task_started', tool_use_id: a.id, description: a.description ?? 'part', subagent_type: a.type ?? 'general-purpose' })
    out({ type: 'user', parent_tool_use_id: a.id, message: { content: [{ type: 'text', text: a.prompt ?? 'do it' }] } })
    let uses = 0
    for (const st of a.steps ?? []) {
      if (stopped) return
      if (st.tool) {
        uses++
        out({ type: 'system', subtype: 'task_progress', tool_use_id: a.id, usage: { total_tokens: 100 * uses, tool_uses: uses, duration_ms: Date.now() - t0 }, last_tool_name: `mcp__team__${st.tool}` })
        const r = await childTool(a.id, st)
        if (st.sayChildResult) childSaid.push(r.text)
      } else if (st.webSearch) {
        // Claude Code's WebSearch in a child: the server's hits only in the structured result (tool_use_result), the
        // search model's own text as a string next to them; the result text may carry other links (never sources)
        uses++
        const id = `toolu_${++toolN}`, q = String(st.webSearch.query ?? 'q')
        out({ type: 'assistant', parent_tool_use_id: a.id, message: { content: [{ type: 'tool_use', id, name: 'WebSearch', input: { query: q } }] } })
        out({ type: 'user', parent_tool_use_id: a.id, tool_use_result: { query: q, results: [{ tool_use_id: 'srvtoolu_1', content: st.webSearch.hits ?? [] }, String(st.webSearch.wrote ?? '')], durationSeconds: 1 },
          message: { content: [{ type: 'tool_result', tool_use_id: id, content: `Web search results for query: "${q}"\n\nLinks: ${JSON.stringify(st.webSearch.textLinks ?? st.webSearch.hits ?? [])}\n\n${st.webSearch.wrote ?? ''}` }] } })
      } else if (st.say !== undefined) out({ type: 'assistant', parent_tool_use_id: a.id, message: { content: [{ type: 'text', text: String(st.say) }] } })
      else if (st.thinking !== undefined) out({ type: 'assistant', parent_tool_use_id: a.id, message: { content: [{ type: 'thinking', thinking: String(st.thinking) }] } })
      else if (st.refuse) out({ type: 'assistant', parent_tool_use_id: a.id, error: 'refusal', message: { stop_reason: 'refusal', content: [{ type: 'text', text: 'API Error: refused' }] } })
      else if (st.apiError) out({ type: 'assistant', parent_tool_use_id: a.id, error: 'rate_limit', message: { content: [{ type: 'text', text: 'API Error: 429 rate limited' }] } })
      else if (st.sleep) await Bun.sleep(Number(st.sleep))
      else if (st.model !== undefined) await callModel(String(st.model), false)
    }
    if (stopped) return
    const ms = Date.now() - t0
    const stats = { totalToolUseCount: uses, totalDurationMs: ms, totalTokens: 100 * uses + 50, ...(a.stats ?? {}) }
    if (a.fail) {
      out({ type: 'system', subtype: 'task_notification', tool_use_id: a.id, status: 'failed', usage: { total_tokens: stats.totalTokens, tool_uses: uses, duration_ms: ms } })
      out({ type: 'user', parent_tool_use_id: null, tool_use_result: `Error: Agent terminated early due to an API error: ${a.fail}`, message: { content: [{ type: 'tool_result', tool_use_id: a.id, is_error: true, content: `Agent terminated early due to an API error: ${a.fail}` }] } })
    } else {
      out({ type: 'system', subtype: 'task_notification', tool_use_id: a.id, status: 'completed', usage: { total_tokens: stats.totalTokens, tool_uses: uses, duration_ms: ms } })
      out({ type: 'user', parent_tool_use_id: null, tool_use_result: { status: 'completed', agentType: a.type ?? 'general-purpose', content: [{ type: 'text', text: a.report ?? `report of ${a.id}` }], ...stats },
        message: { content: [{ type: 'tool_result', tool_use_id: a.id, content: [{ type: 'text', text: `[Subagent hand-back] ${a.report ?? `report of ${a.id}`}` }] }] } })
    }
  }))
  await mainCalls
  for (const t of childSaid) if (!stopped) await say(t)
}

// ---------------- run the directives ----------------
// (what others wrote, quoted before a shared chat's message, chat/prompt.ts sinceOwnBlock: their words, never this turn's)
let directives = ownWords(message).split('\n').filter((l) => l.startsWith('@fake ')).map((l) => JSON.parse(l.slice(6)))
// the server's note that continues an answer after a connect (chat/turn.ts continueAfterConnect): the person's message
// in the session carries what this run does, {"afterContinue": [...]} (the n-th continuation runs the n-th such
// directive; none: it writes nothing). Ignored on any other run.
const continuing = !directives.length && resumed && message.includes('\n[The connect card is finished')
if (continuing) {
  const asked = [...history].reverse().find((h) => h.role === 'user' && !h.text.includes('\n[The connect card is finished'))
  const notes = history.slice(history.lastIndexOf(asked!) + 1).filter((h) => h.role === 'user').length
  const plan = (asked?.text ?? '').split('\n').filter((l) => l.startsWith('@fake ')).map((l) => { try { return JSON.parse(l.slice(6)) } catch { return {} } }).filter((d) => d.afterContinue)
  directives = plan[notes]?.afterContinue ?? []
}
// the fresh start after "Prompt is too long": the directives after the one that ended the earlier run
const fullMarker = path.join(process.cwd(), '.context-full-once')
const fullAt = directives.findIndex((d) => d.contextFullOnce)
if (fullAt >= 0 && fs.existsSync(fullMarker)) directives = directives.slice(fullAt + 1)
// a continuation without its own directives writes nothing (the answer keeps what came before it)
if (!directives.length && !continuing) await say('echo: ' + (message.split('\n')[0] ?? ''))
let lastResult = ''
for (const d of directives) {
  cliAuthText = d.cliAuthText === true
  if (stopped) break
  if (d.say !== undefined) await say(String(d.say))
  else if (d.waitSteer !== undefined) await waitInbox(Number(d.waitSteer))
  else if (d.saySteered) await say(`steered=${steered.map((t) => t.trim().split('\n').at(-1)).join('|')}`)
  else if (d.think !== undefined) await think(String(d.think))
  else if (d.sessionNow) {
    // like Claude Code, which writes the person's message into its session file at once and the answer only when a
    // message ends: a run stopped after this keeps a session without the text it was writing (QA AP-030)
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true })
    fs.writeFileSync(sessionFile, [...history, { role: 'user', text: message }].map((l) => JSON.stringify(l)).join('\n') + '\n')
  } else if (d.tool) {
    // "fromLast": {"arg": "regex"}: an argument taken from the last tool result (the first match), as a model copies a
    // handle a tool returned into its next call
    const args = { ...(d.args ?? {}) }
    for (const [k, re] of Object.entries((d.fromLast ?? {}) as Record<string, string>)) { const m = new RegExp(re).exec(lastResult); if (m) args[k] = m[0] }
    const r = await tool(d.tool, args, !!d.expectImage, !!d.inspectImages)
    lastResult = r
    if (d.sayResult) await say(r)
    // an AI that follows an instruction it found in a tool's result (prompt injection): "@fake {...}" anywhere in a line
    if (d.followResult) for (const line of r.split('\n')) { const m = /@fake (\{.*\})\s*$/.exec(line); if (m) { try { directives.push(JSON.parse(m[1]!)) } catch {} } }
    if (d.sayLength) await say(`length=${r.length} tail=${r.trimEnd().split('\n').at(-1)?.slice(0, 12)}`)
  } else if (d.wrongTool && !codex) {
    // a call by a name Claude Code does not have (the model dropped the mcp__team__ prefix): Claude Code answers it
    // itself, at once, and our tool server never sees it ("invalid": its input check instead)
    turnsUsed++
    closeBlock()
    const id = `toolu_${++toolN}`
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: String(d.wrongTool), input: d.args ?? {} }] } })
    const said = d.invalid ? `InputValidationError: ${d.wrongTool} failed due to the following issue:\nThe required parameter \`x\` is missing` : `Error: No such tool available: ${d.wrongTool}`
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: `<tool_use_error>${said}</tool_use_error>`, is_error: true }] } })
  } else if (d.toolStarted) {
    turnsUsed++
    closeBlock()
    const id = `toolu_${++toolN}`
    if (codex) out({ type: 'item.started', item: { id, type: 'mcp_tool_call', server: 'team', tool: d.toolStarted, arguments: d.args ?? {}, status: 'in_progress' } })
    else out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: `mcp__team__${d.toolStarted}`, input: d.args ?? {} }] } })
  } else if (d.webSearch && !codex) {
    if (maxTurns > 0 && turnsUsed >= maxTurns) { finish({ maxTurns: true }); break }
    turnsUsed++
    closeBlock()
    const id = `toolu_${++toolN}`, q = String(d.webSearch.query ?? 'q')
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'WebSearch', input: { query: q } }] } })
    out({ type: 'user', tool_use_result: { query: q, results: [{ tool_use_id: 'srvtoolu_1', content: d.webSearch.hits ?? [] }, String(d.webSearch.wrote ?? '')], durationSeconds: 1 },
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: `Web search results for query: "${q}"\n\nLinks: ${JSON.stringify(d.webSearch.textLinks ?? d.webSearch.hits ?? [])}\n\n${d.webSearch.wrote ?? ''}` }] } })
    await Bun.sleep(Number(d.webSearch.pause ?? 150))
  } else if (d.sleep) await Bun.sleep(Number(d.sleep))
  else if (d.systemLine) out({ type: 'system', session_id: sessionId, ...d.systemLine })
  // (Claude) one model call ends, with its tokens in the stream (message_start / message_delta), before the run's total
  else if (d.callUsage && !codex) {
    closeBlock()
    out({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: Number(d.callUsage.input ?? 0), output_tokens: 1 } } } })
    out({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: d.callUsage.last ? 'end_turn' : 'tool_use' }, usage: { output_tokens: Number(d.callUsage.output ?? 0) } } })
  }
  else if (d.saySplit !== undefined) await saySplit(String(d.saySplit))
  else if (d.modelUsage !== undefined) resultModelUsage = d.modelUsage
  else if (d.refuseUnless !== undefined) { if (!String(model).includes(d.refuseUnless)) finish({ refused: true }) }
  else if (d.fail) finish({ error: String(d.fail) })
  else if (d.claudeFail) { if (!codex) finish({ error: String(d.claudeFail) }) }
  else if (d.startFail) { process.stderr.write("bwrap: Can't find source path /var/lib/mycel/app/current/native/mycel-bridge: Permission denied\n"); process.exit(1) }
  else if (d.diskFull) { process.stderr.write("Error: ENOSPC: no space left on device, write\n"); process.exit(1) }
  else if (d.contextFullOnce || d.contextFull) {
    if (d.contextFullOnce) fs.writeFileSync(fullMarker, '1')
    finish({ error: 'Prompt is too long: 201234 tokens > 200000 maximum' })
  } else if (d.crashOnce) {
    const marker = path.join(process.cwd(), '.crashed-once')
    if (!fs.existsSync(marker)) { fs.writeFileSync(marker, '1'); process.exit(3) }
  } else if (d.echo === 'system') await sayEcho(system)
  else if (d.echo === 'message') await sayEcho(message)
  else if (d.echo === 'model') await say(`model=${model}`)
  else if (d.echo === 'resume') await say(`resumed=${resumed}`)
  else if (d.model !== undefined) await callModel(String(d.model), true, d.modelExtra && typeof d.modelExtra === 'object' ? d.modelExtra : {})
  else if (d.echo === 'secrets') await say(secretsVisible())
  else if (d.direct) {
    let reached = false
    try { await fetch(String(d.direct), { signal: AbortSignal.timeout(3000) }); reached = true } catch {}
    await say(`direct=${reached ? 'reached' : 'blocked'}`)
  } else if (d.echo === 'history') await sayEcho(history.map((h) => `${h.role}: ${h.text.split('\n')[0]}`).join(' | ') || '(no history)')
  else if (d.echo === 'codexEnv') {
    const home = process.env.CODEX_HOME ?? ''
    let auth: any = null
    try { auth = JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf8')) } catch {}
    const px = process.env.HTTPS_PROXY ? new URL(process.env.HTTPS_PROXY) : null
    const conf = (k: string) => { const a = argv.find((x) => x.startsWith(k + '=')); return a ? a.slice(k.length + 1).replace(/^"|"$/g, '') : null }
    const tok = auth?.tokens?.access_token ?? auth?.OPENAI_API_KEY ?? ''
    await sayEcho(JSON.stringify({ codexHome: path.relative(process.cwd(), home), account: auth?.tokens?.account_id ?? null, authMode: auth?.auth_mode ?? null,
      turnToken: /^mpx_[A-Za-z0-9_-]{43}$/.test(tok), refresh: auth?.tokens?.refresh_token ?? null,
      homeEmpty: fs.readdirSync(process.env.HOME!).length === 0,
      proxyUser: px?.username ?? null, proxyHost: px ? `${px.hostname}:${px.port}` : null, sslCertFile: process.env.SSL_CERT_FILE ?? null,
      provider: conf('model_provider'), baseUrl: conf('model_providers.teamax.base_url'), chatgptBaseUrl: conf('chatgpt_base_url'),
      refreshOverride: process.env.CODEX_REFRESH_TOKEN_URL_OVERRIDE ?? null, apiKeyEnv: process.env.OPENAI_API_KEY ?? process.env.CODEX_API_KEY ?? null,
      credStore: argv.includes('cli_auth_credentials_store="file"') }))
  } else if (d.codexModel !== undefined) await callCodexModel(String(d.codexModel))
  else if (d.codexBackground) await say(`background=${await codexBackground()}`)
  else if (d.codexSearch !== undefined) await say(`search=${await codexSearch(String(d.codexSearch))}`)
  else if (d.codexOpen !== undefined) await say(`open=${await codexOpen(String(d.codexOpen))}`)
  else if (d.modelAny !== undefined) { if (codex) await callCodexModel(String(d.modelAny)); else await callModel(String(d.modelAny)) }
  else if (d.dumpHome) {
    const seen: string[] = []
    const walk = (dir: string, depth = 0) => {
      if (depth > 6) return
      let names: string[] = []
      try { names = fs.readdirSync(dir) } catch { return }
      for (const n of names) {
        const f = path.join(dir, n)
        let st: fs.Stats
        try { st = fs.lstatSync(f) } catch { continue }
        if (st.isDirectory()) walk(f, depth + 1)
        else if (st.isFile() && st.size < 256 * 1024) try { seen.push(`${path.relative(process.cwd(), f)}:${fs.readFileSync(f, 'utf8')}`) } catch {}
      }
    }
    walk(process.cwd())
    await sayEcho(Buffer.from(seen.join('\n')).toString('base64'))
  } else if (d.refreshAuth) {
    const f = path.join(process.env.CODEX_HOME!, 'auth.json')
    const j = JSON.parse(fs.readFileSync(f, 'utf8'))
    j.tokens.account_id = String(d.refreshAuth); j.tokens.refresh_token = 'rt-' + Date.now(); j.last_refresh = new Date().toISOString()
    fs.writeFileSync(f + '.new', JSON.stringify(j)); fs.renameSync(f + '.new', f)
    await say('refreshed')
  } else if (d.claudeCall) {
    const p = codexProxy()
    let status = 'error'
    try {
      const r = await fetch(`http://${p.host}:${p.port}/v1/messages`, { method: 'POST', headers: { 'x-api-key': p.token, 'content-type': 'application/json' }, body: '{"model":"claude-x","max_tokens":1,"messages":[]}' })
      status = String(r.status)
    } catch (e) { status = 'error ' + (e as Error).message }
    await say(status)
  } else if (d.readAbs !== undefined) {
    let ok = false
    try { fs.readFileSync(String(d.readAbs)); ok = true } catch {}
    await say(`read=${ok ? 'ok' : 'blocked'}`)
  } else if (d.exists !== undefined) {
    let there = true
    try { fs.lstatSync(path.join(process.cwd(), String(d.exists))) } catch { there = false }
    await say(String(there))
  } else if (d.linkAuth) {
    const f = path.join(process.env.CODEX_HOME!, 'auth.json')
    fs.rmSync(f); fs.symlinkSync(String(d.linkAuth), f)
    await say('linked')
  } else if (d.connect) {
    const p = codexProxy()
    const status = await new Promise<string>((res) => {
      const c = require('node:net').connect(Number(p.port), p.host)
      let b = ''
      c.on('connect', () => c.write(`CONNECT ${d.connect} HTTP/1.1\r\nHost: ${d.connect}\r\nProxy-Authorization: Basic ${Buffer.from(`turn:${p.token}`).toString('base64')}\r\n\r\n`))
      c.on('data', (x: Buffer) => { b += x.toString(); if (b.includes('\r\n')) { c.destroy(); res(b.split('\r\n')[0]!) } })
      c.on('error', (e: Error) => res('error ' + e.message))
      c.on('close', () => res(b.split('\r\n')[0] || 'closed'))
    })
    await say(status)
  } else if (d.agents) await runAgents(d.agents, Number(d.lateAgentLine ?? 0), Array.isArray(d.alongside) ? d.alongside : [])
  else if (d.init) { /* reported in the init event above */ }
  else if (d.echo === 'agents') { const f = arg('--agents'); await sayEcho(f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '(no --agents)') }
  else if (d.echo === 'subagentPrompt') { const f = arg('--append-subagent-system-prompt-file'); await sayEcho(f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '(none)') }
  else if (d.echo === 'args') await sayEcho(JSON.stringify(argv))
  else if (d.echo === 'tools') {
    await startBridge()
    const l = br ? await rpc('tools/list', {}) : { result: { tools: [] } }
    await sayEcho((l.result?.tools ?? []).map((t: any) => t.name).sort().join(','))
  } else if (d.echo === 'toolDescriptions') {
    // every tool's name and description as the engine is given them (tests/unit/b-guests-prompt.test.ts)
    await startBridge()
    const l = br ? await rpc('tools/list', {}) : { result: { tools: [] } }
    await sayEcho(JSON.stringify(Object.fromEntries((l.result?.tools ?? []).map((t: any) => [t.name, String(t.description ?? '')]))))
  } else if (d.echo === 'toolSchemas') {
    // the whole tool list as the engine gets it, in its order (tests/unit/engine-prompt-pin.test.ts)
    await startBridge()
    const l = br ? await rpc('tools/list', {}) : { result: { tools: [] } }
    await sayEcho(JSON.stringify(l.result?.tools ?? []))
  }
}
finish()
