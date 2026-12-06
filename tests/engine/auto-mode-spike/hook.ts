// Spike PreToolUse hook: stands in for "ask the desktop app whether an Always rule covers this line".
// SPIKE_ALWAYS: JSON list of exact terminal_run lines an Always rule covers -> allow. SPIKE_HOOK_ASK: JSON list -> ask.
import fs from 'node:fs'
const input = JSON.parse(await new Response(Bun.stdin.stream()).text())
const cmd = input.tool_input?.command
const always: string[] = JSON.parse(process.env.SPIKE_ALWAYS ?? '[]')
const askList: string[] = JSON.parse(process.env.SPIKE_HOOK_ASK ?? '[]')
let decision: string | null = null
if (input.tool_name === 'mcp__team__terminal_run' && always.includes(cmd)) decision = 'allow'
if (input.tool_name === 'mcp__team__terminal_run' && askList.includes(cmd)) decision = 'ask'
fs.appendFileSync(process.env.SPIKE_LOG!, JSON.stringify({ t: Date.now(), ev: 'hook', event: input.hook_event_name, tool: input.tool_name, cmd, decision, mode: input.permission_mode }) + '\n')
if (decision) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: decision === 'allow' ? 'An Always rule on the desktop covers this line' : 'Received code: asks once' } }))
process.exit(0)
