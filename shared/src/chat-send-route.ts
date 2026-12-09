// Where a send from a chat's main box goes (docs/decisions/20261210-shared-chat-group-chat.md "Rule, the box";
// docs/decisions/20261210-main-box-mentions.md): to Trina (POST /api/chats/:id/messages, a turn) or to the people of a
// shared chat (POST /api/chats/:id/people-messages, no turn). One rule for every app.
//   - A chat of one person has no switch: everything goes to Trina.
//   - In a shared chat the switch decides ("✦ to Trina / to people", remembered per chat, starting on Trina), except:
//     "@<Trina's name>" at the start asks her whatever the switch says (the name is taken off the text), and so does a
//     reply to one of her answers; a reply to a person never asks her (it goes to the people).
//   - An @person mention never decides anything: it is kept with the message wherever it goes.

/** What the send replies to, as the app knows it: one of Trina's answers (`ai`) or a person's message. */
export interface RouteReply { ai: boolean }

export interface SendRouteInput {
  /** the chat is shared (Chat.shared present) */
  shared: boolean
  /** the switch's side in this chat */
  toggle: 'trina' | 'people'
  text: string
  replyTo?: RouteReply | null
  /** Trina's names in the app's languages, without "@" (the app passes its own i18n names) */
  aiNames: readonly string[]
}

/** The send's way and its text (an "@<Trina>" at the start taken off when it decided the way). */
export function sendRoute(i: SendRouteInput): { to: 'trina' | 'people'; text: string } {
  if (!i.shared) return { to: 'trina', text: i.text }
  const lead = i.text.match(/^\s*@([^\s,:;.!?]+)[\s,:;.!?]*/u)
  if (lead && i.aiNames.some((n) => n.length > 0 && lead[1]!.normalize('NFC').toLowerCase() === n.normalize('NFC').toLowerCase())) {
    return { to: 'trina', text: i.text.slice(lead[0].length) }
  }
  if (i.replyTo) return { to: i.replyTo.ai ? 'trina' : 'people', text: i.text }
  return { to: i.toggle, text: i.text }
}
