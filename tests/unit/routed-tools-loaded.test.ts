// A tool the instructions send a kind of request to, in everyday words ("When the user refers to an earlier
// conversation … call search_chats"), is loaded with every request on every engine, never on demand (plan
// docs/AGENTS/plan/20261201-1912-past-chat-search-reach.md). QA 2026-12-01: with search_chats on demand, the words of
// "그럼 지난번에 … 얘기한 대화도 찾아줘" matched the loaded room tools, and in 1 of 5 runs Claude Code answered that it
// cannot search earlier chats. This reads every rule of chat/prompt.ts, so a new rule or a list change is checked too.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { ON_DEMAND_TOOLS } from '../../server/src/engine/api-tools-defer'
import { CLAUDE_ON_DEMAND_TOOLS } from '../../server/src/mcp/protocol'

const PROMPT = fs.readFileSync(path.join(import.meta.dir, '..', '..', 'server', 'src', 'chat', 'prompt.ts'), 'utf8')

/** the tools a rule routes a kind of request to: "when the user asks / refers / means / names …, call (or use) X" */
function routedTools(src: string): Set<string> {
  const out = new Set<string>()
  for (const m of src.matchAll(/when the user (?:asks|refers|means|names)[^.]*?(?:call|use) ([a-z]+_[a-z_]+)/gi)) out.add(m[1]!)
  return out
}

describe('tools the instructions route requests to', () => {
  const routed = routedTools(PROMPT)
  test('the rules are found (search_chats, shared_with_me and the others)', () => {
    for (const t of ['search_chats', 'shared_with_me', 'looking_at', 'my_folders']) expect(routed.has(t)).toBe(true)
  })
  test('none of them is loaded on demand, on Claude Code, Codex or the API engine', () => {
    expect([...routed].filter((t) => ON_DEMAND_TOOLS.has(t) || CLAUDE_ON_DEMAND_TOOLS.has(t))).toEqual([])
  })
})
