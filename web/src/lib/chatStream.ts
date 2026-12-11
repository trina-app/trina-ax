// The props pages/Chat.tsx gives each question of the stream, the same rule in every chat (private, shared, project:
// docs/decisions/20261211-one-chat-stream.md). Kept here, with no React, so a test renders the props a private and a
// shared chat really get (web/test/unit/one-chat-stream.test.tsx).

export interface StreamContext {
  meId: string
  /** the chat is shared with people (a shared or project chat) */
  shared: boolean
  /** I may only read it */
  readOnly: boolean
  /** a room's side chat opened as a full chat */
  sideChat: boolean
  /** the questions of the stream, to know whether someone else asked any */
  messages: readonly { role: string; author?: { id: string } | null }[]
}

/** Someone else's name and face above their question (a shared chat, or a fork of one that keeps their names), never
 * above mine; mine to edit unless I only read the chat. */
export function questionRowProps(m: { author?: { id: string } | null }, c: StreamContext): { showAuthor: boolean; canEdit: boolean; sideChat: boolean } {
  const authorsShown = c.shared || c.messages.some((x) => x.role === 'user' && !!x.author && x.author.id !== c.meId)
  const mine = !c.shared || m.author?.id === c.meId
  return {
    showAuthor: authorsShown && (m.author ? m.author.id !== c.meId : c.shared),
    canEdit: !c.readOnly && mine,
    sideChat: c.sideChat,
  }
}
