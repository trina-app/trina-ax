// Where a send from a chat's main box goes (docs/decisions/20261210-group-chat-at-only.md, which replaced the switch of
// docs/decisions/20261210-shared-chat-group-chat.md "Rule, the box"): to Trina (POST /api/chats/:id/messages, a turn)
// or to the people of a shared chat (POST /api/chats/:id/people-messages, no turn). One rule for every app.
//   - A chat of one person: everything goes to Trina, no "@" needed.
//   - A shared chat: to Trina only when the text calls her, "@<Trina's name>" anywhere in it (as a bot in Slack, Teams
//     or KakaoTalk); else to the people. Her name in any of the app's languages counts (트리나, Trina, トリナ), and in
//     Korean a particle or an honorific may follow it ("@트리나야", "@트리나에게", "@트리나님"); a longer word does not
//     ("@트리나봇"), nor an address ("@Trina.com", "x@trina.com"). A call inside inline code, a code block or a "> "
//     quote is not a call (as Slack). A reply to one of her answers starts with "@<Trina>" in the box (the app puts it
//     there; taking it out makes the reply people-only).
//   - One rule for the call's words, wherever it was typed (start, middle, end; QA 12-10): the message keeps it as
//     typed (the chat shows it as a mention), and what Trina reads as the request has every call taken out, its Korean
//     particle with it (`withoutCalls`, at the server: chat/turn.ts composeMessage).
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

/** The send's way; the text as typed either way (the call stays in the message: Trina's request loses it at the
 * server, withoutCalls) */
export function sendRoute(i: SendRouteInput): { to: 'trina' | 'people'; text: string } {
  if (!i.shared) return { to: 'trina', text: i.text }
  return { to: callsAi(i.text, [...AI_CALL_NAMES, ...(i.aiNames ?? [])]) ? 'trina' : 'people', text: i.text }
}

/** The request as Trina reads it: every call ("@트리나", "@트리나야", "@Trina,") taken out wherever it stands, outside code
 * and quotes (where it was never a call), the spaces and the comma after it tidied. Nothing but calls: the text as is. */
export function withoutCalls(text: string, aiNames: readonly string[] = []): string {
  const re = callOf([...AI_CALL_NAMES, ...aiNames])
  if (!re) return text
  const all = new RegExp(re.source, 'giu')
  // code (fenced, inline) and quote lines stay as they are; calls go from the rest
  const parts = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`|^[ \t]*>.*$)/m)
  const tidy = (p: string) => p
    .replace(all, (_m, before: string) => `${before}\u0000`)
    // a call that began a line takes the space or the comma after it; elsewhere the space before it
    .replace(/(^|\n)([ \t]*)\u0000[ \t]*[,，、:]?[ \t]*/gu, '$1$2')
    .replace(/[ \t]*\u0000/g, '')
    .replace(/[ \t]+([,.!?，。！？])/gu, '$1')
  const out = parts.map((p, i) => (i % 2 ? p : tidy(p))).join('').trim()
  return out || text
}
