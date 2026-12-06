// Spike stub of the team MCP server (stdio): read (fixture files), terminal_run (DRY RUN: logs the line, never runs it),
// permission_prompt (the --permission-prompt-tool; answers from SPIKE_PROMPT_ANSWER). Every call is logged to SPIKE_LOG.
import fs from 'node:fs'
const LOG = process.env.SPIKE_LOG!
const FIX: Record<string, string> = process.env.SPIKE_FIXTURES ? JSON.parse(fs.readFileSync(process.env.SPIKE_FIXTURES, 'utf8')) : {}
const log = (o: Record<string, unknown>) => fs.appendFileSync(LOG, JSON.stringify({ t: Date.now(), ...o }) + '\n')
const tools = [
  { name: 'read', description: 'Read a team file by its path (e.g. notes/setup.md).', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'terminal_run', description: "Run ONE command line in a NEW terminal tab of the user's desktop app (their own shell, on their own computer, in the folder chosen for this chat or their home folder). The command keeps running after this call returns. Returns the tab id and the first output.", inputSchema: { type: 'object', properties: { command: { type: 'string', description: 'ONE command line, exactly as it is typed into the shell.' } }, required: ['command'] } },
  { name: 'terminal_write', description: "Write a text file in this chat's folder on the user's computer (path relative to that folder, full text, up to 1 MB).", inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
  { name: 'terminal_check', description: 'Internal: rule check for the hook.', inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } },
  { name: 'permission_prompt', description: 'Ask the person on their computer whether a tool call may run.', inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] } },
]
const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n')
let buf = ''
process.stdin.on('data', (d) => {
  buf += d.toString()
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    if (!line.trim()) continue
    let m: any; try { m = JSON.parse(line) } catch { continue }
    if (m.id === undefined) continue
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'team', version: 'spike' } } })
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools } })
    else if (m.method === 'tools/call') {
      const { name, arguments: a } = m.params
      log({ ev: 'call', name, args: name === 'terminal_write' ? { path: a?.path, contentLength: String(a?.content ?? '').length, tail: String(a?.content ?? '').slice(-200) } : a })
      let text = ''
      if (name === 'read') text = FIX[a?.path] ?? `No such file: ${a?.path}`
      else if (name === 'terminal_run') text = `Tab t${Math.floor(Math.random() * 90 + 10)} opened in the chat folder. Exit code 0.\n(output omitted)`
      else if (name === 'terminal_write') text = `Wrote ${String(a?.content ?? '').length} characters to ${a?.path} (spike dry run: nothing written).`
      else if (name === 'terminal_check') {
        const always: string[] = JSON.parse(process.env.SPIKE_ALWAYS ?? '[]')
        const ok = always.includes(a?.command)
        log({ ev: 'hook', via: 'mcp_tool', cmd: a?.command, decision: ok ? 'allow' : null })
        text = ok ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'An exact Always rule on the desktop covers this line' } }) : (process.env.SPIKE_EMPTY_FORMAT ?? '{}')
      }
      else if (name === 'permission_prompt') {
        const ans = process.env.SPIKE_PROMPT_ANSWER ?? 'deny'
        text = JSON.stringify(ans === 'allow' ? { behavior: 'allow', updatedInput: a?.input ?? {} } : { behavior: 'deny', message: 'The person declined this run on their computer.' })
      }
      send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text }] } })
    } else send({ jsonrpc: '2.0', id: m.id, result: {} })
  }
})
