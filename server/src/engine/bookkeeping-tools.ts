// Bookkeeping tools: they change nothing outside this chat's own title and the answer's to-do list (chat/title.ts
// set_title, chat/tools.ts todo_write). Offered on some turns and not others (set_title only while a chat has no title
// of its own), they are still in a resumed engine session that used them earlier: since tool search (#883) Claude Code
// sends their definitions again on a later turn. The lockdown (model proxy checkToolNames, the init check) lets these
// names through on any turn instead of stopping the answer "for safety" (QA 2026-12-01: a follow-up stopped for
// mcp__team__set_title), and a call on a turn that does not offer them answers plainly (mcp/protocol.ts). Every other
// tool keeps the exact per-turn list. Plan: docs/AGENTS/plan/20261201-1027-lockdown-bookkeeping-tools.md.

export const BOOKKEEPING_TOOLS: ReadonlySet<string> = new Set(['set_title', 'todo_write'])

/** What a call of a bookkeeping tool the turn does not offer answers (no error: nothing is wrong, the AI goes on). */
export function bookkeepingNotOffered(name: string): string {
  return name === 'set_title'
    ? 'Not needed: this chat already has its title. Go on with the answer.'
    : `Not available in this answer (${name}). Go on with the answer.`
}
