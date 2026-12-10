// Where a send from a chat's main box goes (docs/decisions/20261210-group-chat-at-only.md, which replaced the switch of
// docs/decisions/20261210-shared-chat-group-chat.md "Rule, the box"): to Trina (POST /api/chats/:id/messages, a turn)
// or to the people of a shared chat (POST /api/chats/:id/people-messages, no turn). One rule for every app.
//   - A chat of one person: everything goes to Trina, no "@" needed.
//   - A shared chat: to Trina only when the text calls her, "@<Trina's name>" anywhere in it (as a bot in Slack, Teams
//     or KakaoTalk); else to the people. Her name in any of the app's languages counts (트리나, Trina, トリナ), and in
//     Korean a particle or an honorific may follow it ("@트리나야", "@트리나에게", "@트리나님"); a longer word does not
//     ("@트리나봇"), nor an address ("@Trina.com", "x@trina.com"). A call inside inline code, a code block or a "> "
//     quote is not a call (as Slack). A reply to one of her answers starts with "@<Trina>" in the box (the app puts it
//     there; taking it out makes the reply people-only). An "@<Trina>" at the very start is taken off the text.
//   - An @person mention never decides anything: it is kept with the message wherever it goes.
import { PRODUCT } from './product'
import { AI_OWN_NAMES, PRODUCT_NAMED_AFTER_AI } from './api/rooms'

/** The names "@" calls Trina by, in every language of the app (the core edition: the product's short name) */
export const AI_CALL_NAMES: readonly string[] = PRODUCT_NAMED_AFTER_AI ? AI_OWN_NAMES : [PRODUCT.shortName]

export interface SendRouteInput {
  /** the chat is shared (Chat.shared present) */
  shared: boolean
  text: string
  /** more names than AI_CALL_NAMES (the app's own i18n name), without "@" */
  aiNames?: readonly string[]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** a Korean honorific, then up to two particles, right after the name: "@트리나님께", "@트리나야", "@트리나에게는" */
const KO_TAIL = '(?:님|씨)?(?:에게서|에게|한테서|한테|께서|께|이랑|랑|하고|이여|여|야|아|요|는|은|가|이|도|만|와|과|의|를|을|으로|로|부터|까지|처럼|보고){0,2}'
/** what may stand after a call: the end, a space or a sign, never a letter, a digit or an address's "." + word */
const AFTER = '(?=$|[^\\p{L}\\p{N}_.\\-@]|[.\\-](?![\\p{L}\\p{N}]))'

const callOf = (names: readonly string[]) => {
  const alts = [...new Set(names.filter((n) => n.length > 0).map((n) => escape(n.normalize('NFC'))))]
  return alts.length ? new RegExp(`(^|[^\\p{L}\\p{N}_@.])@(?:${alts.join('|')})${KO_TAIL}${AFTER}`, 'iu') : null
}

/** The text without what a call there would not count in: fenced code blocks, inline code and "> " quote lines */
export function outsideCode(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/^[ \t]*>.*$/gm, ' ')
}

/** Whether the text calls Trina ("@<Trina>" anywhere outside code and quotes, as a word of its own) */
export function callsAi(text: string, aiNames: readonly string[] = []): boolean {
  return !!callOf([...AI_CALL_NAMES, ...aiNames])?.test(outsideCode(text.normalize('NFC')))
}

/** The send's way and its text (an "@<Trina>" at the very start taken off when it sends to her). */
export function sendRoute(i: SendRouteInput): { to: 'trina' | 'people'; text: string } {
  if (!i.shared) return { to: 'trina', text: i.text }
  const names = [...AI_CALL_NAMES, ...(i.aiNames ?? [])]
  if (!callsAi(i.text, names)) return { to: 'people', text: i.text }
  const lead = i.text.match(/^\s*@([^\s,:;.!?]+)[\s,:;.!?]*/u)
  const strip = lead && names.some((n) => n.length > 0 && lead[1]!.normalize('NFC').toLowerCase() === n.normalize('NFC').toLowerCase())
  return { to: 'trina', text: strip ? i.text.slice(lead[0].length) : i.text }
}
