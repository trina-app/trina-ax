// Where a send from a chat's main box goes (docs/decisions/20261210-group-chat-at-only.md, which replaced the switch of
// docs/decisions/20261210-shared-chat-group-chat.md "Rule, the box"): to Trina (POST /api/chats/:id/messages, a turn)
// or to the people of a shared chat (POST /api/chats/:id/people-messages, no turn). One rule for every app.
//   - A chat of one person: everything goes to Trina, no "@" needed.
//   - A shared chat: to Trina only when the text calls her, "@<Trina's name>" anywhere in it (as a bot in Slack, Teams
//     or KakaoTalk); else to the people. A reply to one of her answers starts with "@<Trina>" in the box (the app puts
//     it there; taking it out makes the reply people-only). An "@<Trina>" at the very start is taken off the text.
//   - An @person mention never decides anything: it is kept with the message wherever it goes.

export interface SendRouteInput {
  /** the chat is shared (Chat.shared present) */
  shared: boolean
  text: string
  /** Trina's names in the app's languages, without "@" (the app passes its own i18n names) */
  aiNames: readonly string[]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** "@<one of the names>" as a word of its own: not inside an address (mail@trina.com) or a longer name (@트리나봇) */
const callOf = (names: readonly string[]) => {
  const alts = names.filter((n) => n.length > 0).map((n) => escape(n.normalize('NFC')))
  return alts.length ? new RegExp(`(^|[^\\p{L}\\p{N}_@.])@(?:${alts.join('|')})(?=$|[^\\p{L}\\p{N}_])`, 'iu') : null
}

/** Whether the text calls Trina ("@<Trina>" anywhere in it, as a word of its own) */
export function callsAi(text: string, aiNames: readonly string[]): boolean {
  return !!callOf(aiNames)?.test(text.normalize('NFC'))
}

/** The send's way and its text (an "@<Trina>" at the very start taken off when it sends to her). */
export function sendRoute(i: SendRouteInput): { to: 'trina' | 'people'; text: string } {
  if (!i.shared) return { to: 'trina', text: i.text }
  if (!callsAi(i.text, i.aiNames)) return { to: 'people', text: i.text }
  const lead = i.text.match(/^\s*@([^\s,:;.!?]+)[\s,:;.!?]*/u)
  const strip = lead && i.aiNames.some((n) => n.length > 0 && lead[1]!.normalize('NFC').toLowerCase() === n.normalize('NFC').toLowerCase())
  return { to: 'trina', text: strip ? i.text.slice(lead[0].length) : i.text }
}
