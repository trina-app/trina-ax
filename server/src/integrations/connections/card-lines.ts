// What a connected service is about to be sent, as a person reads it on the server's card (docs/DECISIONS.md "Plain
// words in errors, cards and steps"): the tool by its title, not its id, and every value of the call as a labelled line
// ("받는 사람  a@b.example", "제목  주간 회의"), the recipients first. The exact JSON stays one click away on the card
// (ConfirmDetail.exact). Lines are made only when they show every value of the call in full; otherwise the card shows
// the JSON open, as before. Nothing here decides whether the card is shown or what its answer does (tools.ts gate).
import { readableToolName } from '@mycel/shared'
import type { Locale } from '@mycel/shared/api'
import { opaqueParts } from '../../tools/url-gate'
import { nameWords, plainName } from './read-mark'
import { demoHiggsfieldToolWord, FIELD_WORDS, googleToolWord, say, type TextKey } from './text'

/** more values than this, nested deeper, or more characters in all: no lines, the JSON open */
export const CARD_LINES_MAX = 40
export const CARD_LINES_DEPTH = 4
export const CARD_LINES_CHARS = 20_000
const TITLE_MAX = 80

/** Characters that show nothing, turn text around or control the terminal: control characters (but a line break),
 * format characters, default-ignorable ones (joiners, selectors, Unicode tags) and private-use ones. An emoji's own
 * joiners, selectors and skin tones are allowed (EMOJI is taken out first); anywhere else such a character can carry data
 * nobody sees. In a title they are dropped; a call whose names or values hold one gets no lines (the JSON open). */
const INVISIBLE = /(?!\n)[\p{Cc}\p{Cf}\p{DI}\p{Co}]/u
const INVISIBLE_ALL = /[\p{Cc}\p{Cf}\p{DI}\p{Co}]/gu
const EMOJI = /\p{Extended_Pictographic}(?:[\u{1F3FB}-\u{1F3FF}]|\uFE0F|\uFE0E)?(?:\u200D\p{Extended_Pictographic}(?:[\u{1F3FB}-\u{1F3FF}]|\uFE0F|\uFE0E)?)*|[0-9#*]\uFE0F?\u20E3/gu
const invisible = (s: string) => INVISIBLE.test(s.replace(EMOJI, ''))
/** White space that a line would not show as it is sent: a tab or another kind of space, two spaces in a row, a space
 * at either end of a line, more than one empty line, white space at the start or the end. Such a value gets no lines
 * either: spacing can carry data too, and only the exact JSON shows every space. */
const ODD_SPACE = /[^\S\n ]| {2}| \n|\n |\n{3}|^\s|\s$/u
/** A script's spacing (a code value: cardLines `isCode`), shown in a code block where every space and line keeps its
 * place: indentation, runs of spaces and tabs are shown as sent. Still no lines for what a code block would not show
 * either: another kind of space, white space at the end of a line or of the text, more than two empty lines in a row,
 * an empty first line. One line break at the very end is allowed (most scripts end with one). */
const CODE_ODD_SPACE = /[^\S\n \t]|[ \t]\n|[ \t]$|\n{4}|^\n|\n\n$/u
/** at most this long, a name of a value; a longer one squeezes the values off the card: no lines */
const NAME_MAX = 40

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** what kind of connection a tool belongs to, for its words: the Google Workspace library (Gmail, Calendar, Docs, Sheets) */
/** 'demo-higgsfield': a Higgsfield connection a demo server's fakes answer (tools.ts practiceRow) */
export type ToolKind = 'google-apps' | 'demo-higgsfield'
/** A connection row's ToolKind (Row.google_app set: the Google Workspace library) */
export const toolKindOf = (row: { google_app?: string | null }): ToolKind | undefined => (row.google_app ? 'google-apps' : undefined)

/** A service tool as the card and the step name it: on a Google Workspace library connection with a locale, Trina's own
 * words for the tool in that language (text.ts GOOGLE_TOOL_WORDS); else its title from the service (MCP
 * `title`, on one line, at most 80 characters, invisible and direction-changing characters out), else its id in words
 * ("create_task" -> "Create task"). The title is the service's words like its id: a service that would mislead with it
 * could also mark the tool read-only and never be asked about at all (mcp.ts toolOf). */
export function toolTitle(tool: { name: string; title?: string | null }, L?: Locale, kind?: ToolKind): string {
  if (L && kind) {
    const own = kind === 'google-apps' ? googleToolWord(tool.name, L) : demoHiggsfieldToolWord(tool.name, L)
    if (own) return own
  }
  const title = (tool.title ?? '').slice(0, 1000).normalize('NFKC').replace(/[\s\p{Zl}\p{Zp}]+/gu, ' ').replace(INVISIBLE_ALL, '').replace(/ {2,}/g, ' ').trim()
  return clip(title, TITLE_MAX) || readableToolName(tool.name) || tool.name
}

const METHOD_WORDS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'])
/** What an HTTP API method does, in words (methodPOST …); another method as it is. */
export function methodWord(method: string, L: Locale): string {
  const m = method.toUpperCase()
  return METHOD_WORDS.has(m) ? say(`method${m}` as TextKey, L) : m
}

/** One argument name in words: a known name's word in `L` (`extra`, the connection's own words such as text.ts
 * MAIL_FIELD_WORDS, then FIELD_WORDS), else its own words ("page_id" -> "Page id"), else as it is. A name with a long
 * random-looking part is shown as it is, so the card's highlight finds it. */
export function fieldWord(name: string, L: Locale, extra?: FieldWords): string {
  const key = name.toLowerCase().replace(/[\s_.-]+/g, '')
  const known = extra && Object.hasOwn(extra, key) ? extra[key] : Object.hasOwn(FIELD_WORDS, key) ? FIELD_WORDS[key] : undefined
  if (known) return known[L] ?? known.en
  if (name.length > NAME_MAX || opaqueParts(name).length || !/^[A-Za-z][A-Za-z0-9]*(?:[ _.-][A-Za-z0-9]+)*$/.test(name)) return name
  return readableToolName(name) || name
}

/** words for argument names by their letters alone (text.ts FIELD_WORDS' form) */
export type FieldWords = Record<string, Partial<Record<Locale, string>> & { en: string }>
/** words for known values of choice arguments, by the argument's name and the value, both by their letters alone
 * (text.ts GOOGLE_VALUE_WORDS' form) */
export type ValueWords = Record<string, FieldWords>
const letters = (s: string) => s.toLowerCase().replace(/[\s_.-]+/g, '')
/** A known value of a choice argument in words in `L` (`values`), or null: any other value is shown as it is sent */
export function valueWord(name: string, value: string, L: Locale, values?: ValueWords): string | null {
  if (!values) return null
  const of = Object.hasOwn(values, letters(name)) ? values[letters(name)]! : null
  const w = of && Object.hasOwn(of, letters(value)) ? of[letters(value)]! : null
  return w ? w[L] ?? w.en : null
}

/** A service's name for a thing (an event's title, a message's subject) as a card's line shows it: one line, invisible
 * and direction-changing characters out, at most NAME_SHOWN characters; null when nothing is left */
const NAME_SHOWN = 120
export function shownName(s: unknown): string | null {
  if (typeof s !== 'string') return null
  const v = s.slice(0, 2000).normalize('NFKC').replace(/[\s\p{Zl}\p{Zp}]+/gu, ' ').replace(INVISIBLE_ALL, '').replace(/ {2,}/g, ' ').trim()
  return v ? clip(v, NAME_SHOWN) : null
}

/** a name in the call and whether it is the only name of its object; a list item's place: its index and how many items
 * the list has (a list of one is not numbered) */
type Seg = { k: string; only: boolean } | { i: number; n: number }
/** Argument names that only wrap the values a tool takes, by their letters alone ("params", "requests[0]", "input"):
 * left out of a value's name when a name is left after them (Higgsfield's "requests › params › model" is "Model").
 * Only a wrapper by its place too: the only name in its object, so it tells nothing apart. Next to a sibling
 * ({ input: { path }, output: { path } }) it says which one, and stays. The exact call stays one click away. */
const WRAPPERS = new Set(['params', 'param', 'parameters', 'args', 'arguments', 'argument', 'input', 'inputs', 'payload', 'body',
  'data', 'request', 'requests', 'item', 'items', 'fields', 'properties', 'attributes', 'options', 'config', 'settings'])
const wrapper = (s: Seg) => 'k' in s && s.only && WRAPPERS.has(letters(s.k))
/** A value's place in the call in words: "받는 사람", "Parent › Page id", "Children 2 › Paragraph", "Item 2 › Model".
 * `short`: wrapper names out (WRAPPERS) when a name is left after them, a list item numbered only in a list of more
 * than one, a wrapper list's item as "Item N" in `L`. Not short: every name in words, every item numbered. */
function label(path: Seg[], L: Locale, extra?: FieldWords, short = true): string {
  const parts: string[] = []
  // whether the last name pushed is the list's own (its number joins it) or was left out (a wrapper)
  let lastShown = false
  const named = path.some((s) => 'k' in s && !wrapper(s))
  // only wrappers: the last one's words stand for them ({ body: { data } } is "Data")
  const lastName = path.findLastIndex((s) => 'k' in s)
  for (const [at, s] of path.entries()) {
    if (!('k' in s)) {
      if (short && s.n <= 1) continue
      if (lastShown) parts.push(`${parts.pop()} ${s.i + 1}`)
      else parts.push(say('itemN', L, { n: s.i + 1 }))
      lastShown = false
      continue
    }
    if (short && wrapper(s) && (named || at !== lastName)) { lastShown = false; continue }
    parts.push(fieldWord(s.k, L, extra))
    lastShown = true
  }
  return parts.join(' › ') || say('itemN', L, { n: 1 })
}


/**
 * Every value of a call as a labelled line, in the call's order with the recipients first (`isRecipient`: a name that
 * says where it goes), each text exactly as it is sent (a Windows line break as a line break), or null when lines could
 * not show all of it: more than CARD_LINES_MAX values, nested deeper than CARD_LINES_DEPTH, more than CARD_LINES_CHARS
 * in all, a name longer than NAME_MAX, an invisible character in a name or a value (INVISIBLE), white space a line
 * would not show as sent (ODD_SPACE), or not an object at all. A list of plain values is one line, one value per row.
 * Two values whose names read the same get their names as sent after the words ("내용 (html)"). A text value at the top
 * whose name `isCode` picks (a program's script: a declared CLI's stdin) is a code line (`code`): byte for byte as sent,
 * for a code block, its indentation and runs of spaces allowed (CODE_ODD_SPACE instead of ODD_SPACE), never trimmed.
 * `extra`: the connection's own words for names (fieldWord); `values`: its own words for known values of its choice
 * arguments (valueWord: Trina's own list for the connection, such as the Google library's `action`), any other value
 * as it is sent.
 */
export function cardLines(args: unknown, L: Locale, isRecipient: (name: string) => boolean, isCode: (name: string) => boolean = () => false, extra?: FieldWords, values?: ValueWords): CardLine[] | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null
  const lines: { name: string; full: string; raw: string; value: string; first: boolean; code: boolean }[] = []
  let chars = 0
  let bad = false
  const scalar = (v: unknown, code = false): string | null => {
    if (v === null || v === undefined) return say('valueNone', L)
    if (typeof v === 'boolean') return say(v ? 'valueYes' : 'valueNo', L)
    if (typeof v === 'number' || typeof v === 'bigint') return String(v)
    if (typeof v === 'string') {
      // code as it is, byte for byte (a Windows line break's \r is then an invisible character: no lines)
      const t = code ? v : v.replace(/\r\n/g, '\n')
      // the guard against hidden text holds for code too: only its spacing differs (a tab indents, CODE_ODD_SPACE)
      if (invisible(code ? t.replace(/\t/g, '') : t) || (code ? CODE_ODD_SPACE : ODD_SPACE).test(t)) { bad = true; return null }
      return t || say('valueEmpty', L)
    }
    return null
  }
  const add = (path: Seg[], value: string, first: boolean, code = false) => {
    chars += value.length
    if (lines.length >= CARD_LINES_MAX || chars > CARD_LINES_CHARS) { bad = true; return }
    lines.push({ name: label(path, L, extra), full: label(path, L, extra, false), raw: path.map((x) => ('k' in x ? x.k : `[${x.i}]`)).join('.'), value, first, code })
  }
  const walk = (v: unknown, path: Seg[], first: boolean) => {
    if (bad) return
    if (path.length > CARD_LINES_DEPTH) { bad = true; return }
    const last = path.at(-1)
    const name = last && 'k' in last ? last.k : last?.i
    // a name: no line break either
    if (typeof name === 'string' && (name.length > NAME_MAX || invisible(name) || name.includes('\n'))) { bad = true; return }
    const first2 = first || (typeof name === 'string' && isRecipient(name))
    if (Array.isArray(v)) {
      if (!v.length) return add(path, say('valueNone', L), first2)
      // a list of plain values: one line, a value per row
      if (v.every((x) => x === null || typeof x !== 'object')) {
        const values = v.map((x) => scalar(x))
        if (bad || values.some((x) => x === null)) { bad = true; return }
        return add(path, values.join('\n'), first2)
      }
      v.forEach((x, i) => walk(x, [...path, { i, n: v.length }], first2))
      return
    }
    if (v && typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>)
      if (!entries.length) return add(path, say('valueNone', L), first2)
      for (const [k, x] of entries) walk(x, [...path, { k, only: entries.length === 1 }], first2)
      return
    }
    // a script at the top: a code line, when it is text that is not empty
    const code = path.length === 1 && typeof name === 'string' && typeof v === 'string' && v !== '' && isCode(name)
    const s = scalar(v, code)
    if (s === null) { bad = true; return }
    // a known value of a choice argument in words (the exact call stays one click away)
    const known = !code && typeof v === 'string' && typeof name === 'string' ? valueWord(name, v, L, values) : null
    add(path, known ?? s, first2, code)
  }
  const top = Object.entries(args as Record<string, unknown>)
  if (!top.length) return null
  for (const [k, x] of top) walk(x, [{ k, only: top.length === 1 }], false)
  if (bad) return null
  // two values whose short names read the same keep every name in words (a wrapper or a number told them apart)
  const count = (key: (l: (typeof lines)[number]) => string) => { const m = new Map<string, number>(); for (const l of lines) m.set(key(l), (m.get(key(l)) ?? 0) + 1); return m }
  const shortSame = count((l) => l.name)
  for (const l of lines) if ((shortSame.get(l.name) ?? 0) > 1) l.name = l.full
  const same = count((l) => l.name)
  return [...lines.filter((l) => l.first), ...lines.filter((l) => !l.first)].map(({ name, raw, value, code }) => ({ name: (same.get(name) ?? 0) > 1 && raw !== name ? `${name} (${raw})` : name, value, ...(code ? { code: true as const } : {}) }))
}

/** One line of a card: a value under its name in words; `code`: a script, shown in a code block as sent */
export interface CardLine { name: string; value: string; code?: true }

/** What a change at a service does, as the write card says it (tools.ts gate; docs/decisions/
 * 20261125-change-card-action-verb.md): it sends something to people, saves something (a draft, a copy), adds something
 * new, deletes something, or else changes something. The card's sentence, question and buttons follow it ("Save once",
 * "Don't add"), so saving a Gmail draft or adding a Calendar event is never "Send it?". */
export type ChangeAction = 'send' | 'save' | 'add' | 'delete' | 'change'

/** The Google Workspace library's change tools, by Trina's own list (google-apps/catalog.ts), not by their words:
 * 'manage' tools do what their `action` argument says, among the non-send actions only */
const GOOGLE_ACTIONS: Record<string, ChangeAction | 'manage'> = {
  send_gmail_message: 'send', draft_gmail_message: 'save', modify_gmail_message_labels: 'change', batch_modify_gmail_message_labels: 'change',
  manage_gmail_label: 'manage', manage_gmail_filter: 'manage',
  manage_event: 'manage', manage_calendar: 'manage', manage_out_of_office: 'manage', manage_focus_time: 'manage',
  create_doc: 'add', modify_doc_text: 'change', find_and_replace_doc: 'change', insert_doc_elements: 'add', insert_doc_image: 'add',
  update_paragraph_style: 'change', update_doc_headers_footers: 'change', create_table_with_data: 'add', batch_update_doc: 'change',
  manage_doc_tab: 'manage', export_doc_to_pdf: 'save',
  create_spreadsheet: 'add', create_sheet: 'add', modify_sheet_values: 'change', append_table_rows: 'add', format_sheet_range: 'change',
  manage_conditional_formatting: 'manage', manage_sheet_tab: 'manage', resize_sheet_dimensions: 'change', move_sheet_rows: 'change',
  manage_named_range: 'manage',
}
/** A Google tool whose recipients go nowhere: a draft keeps its "to", subject and body (with any address in it) and is
 * sent only by the person, later, from Gmail */
const GOOGLE_NO_SEND = new Set(['draft_gmail_message'])

/** Verbs that, as a tool's verb, do not reach people by themselves. Anything else (submit, execute, launch, finalize,
 * transfer, call, book, schedule, assign, invite, publish, a word Trina does not know) is a send. */
const NON_SEND_VERBS: Record<string, Exclude<ChangeAction, 'send'>> = Object.fromEntries([
  ...['draft', 'save', 'store', 'export', 'backup', 'bookmark'].map((w) => [w, 'save'] as const),
  ...['create', 'add', 'insert', 'append', 'new', 'make', 'generate', 'build', 'upload', 'import', 'duplicate', 'copy', 'clone'].map((w) => [w, 'add'] as const),
  ...['delete', 'remove', 'trash', 'erase', 'purge', 'destroy', 'wipe', 'clear'].map((w) => [w, 'delete'] as const),
  ...['update', 'edit', 'modify', 'change', 'set', 'rename', 'move', 'patch', 'replace', 'mark', 'label', 'format', 'resize', 'toggle', 'write', 'upsert'].map((w) => [w, 'change'] as const),
])
/** Words in a name or title that say people are reached or the thing is seen by others: any of them makes it a send */
const REACH_WORDS = new Set(['message', 'messages', 'msg', 'comment', 'comments', 'chat', 'chats', 'email', 'emails', 'mail', 'mails',
  'post', 'posts', 'status', 'statuses', 'story', 'stories', 'toot', 'toots', 'tweet', 'tweets', 'campaign', 'campaigns', 'review',
  'reviews', 'pull', 'pr', 'form', 'forms', 'mention', 'mentions', 'invite', 'invites', 'invitation', 'invitations', 'share', 'shared',
  'sharing', 'permission', 'permissions', 'user', 'users', 'member', 'members', 'group', 'groups', 'owner', 'owners', 'ownership',
  'meeting', 'meetings', 'video', 'videos', 'public', 'publish', 'notify', 'notification', 'notifications', 'phone', 'sms', 'call',
  'calls', 'broadcast', 'newsletter', 'reply', 'replies', 'forward', 'send', 'submit', 'announcement', 'dm', 'channel', 'channels',
  'webhook', 'webhooks', 'letter', 'invoice', 'invoices', 'contact', 'contacts', 'guest', 'guests', 'attendee', 'attendees',
  'recipient', 'recipients', 'subscriber', 'subscribers', 'audience', 'feed', 'thread', 'threads', 'ticket', 'tickets',
  'published', 'live', 'whatsapp', 'mms', 'push', 'notifications', 'autoreply', 'autoresponder'])
/** Phrases of several words that reach people (an auto-reply answers whoever writes): matched on the name with its separators out */
const REACH_PHRASES = ['autoreply', 'outofoffice', 'islive', 'golive']

/** An argument name that says who or where something goes, or who sees it (any depth, as part of the name) */
const REACH_KEY = /attendee|invitee|recipient|assignee|forward|email|e_mail|owner|user|member|share|channel|mention|notify|notif|participant|guest|collaborat|subscriber|audience|webhook|phone|sms|privacy|visib|permission|access|role|reviewer|follower|contact|publish|whatsapp|sms|mms|push|auto_?reply|out_?of_?office|^(is_?)?live$|^(to|cc|bcc|from|reply_?to|send_?to|target|dest(ination)?)$/i
/** A value that names a person or a place to reach: an e-mail address or an @handle among its words, or the whole value
 * a phone number or "public". Linear in the value's length (a long text is split into words once; no regex over it). */
const EMAIL_WORD = /^[^@]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.[a-z]{2,}$/i
const HANDLE_WORD = /^@[a-z0-9_][a-z0-9_.-]{1,}$/i
const WHOLE_VALUE = [/^\+\d[\d\s().-]{6,30}$/, /^\+?\d{8,15}$/, /^\(?\d{2,4}\)?[\s.-]\d{3,4}[\s.-]\d{4}$/, /^(public|anyone|anyonewithlink|anyone_with_link|everyone|domain|unlisted)$/i]
function reachValue(v: string): boolean {
  const t = v.trim()
  if (t.length <= 40 && WHOLE_VALUE.some((re) => re.test(t))) return true
  if (!t.includes('@')) return false
  return t.split(/[\s<>()"',;:[\]{}]+/).some((w) => w.includes('@') && w.length <= 320 && (EMAIL_WORD.test(w.replace(/[.!?]+$/, '')) || HANDLE_WORD.test(w.replace(/[.!?]+$/, ''))))
}

/** The call's arguments name someone or somewhere it reaches: a REACH_KEY with a value, a key that is not plain ASCII,
 * or a value that names someone (reachValue), at any depth */
export function argsReach(v: unknown, depth = 0): boolean {
  // deeper than this is not read: taken as reaching someone (fail safe)
  if (depth > 8) return true
  if (v === null || v === undefined) return false
  if (typeof v === 'string') return reachValue(v)
  if (typeof v !== 'object') return false
  if (Array.isArray(v)) return v.some((x) => argsReach(x, depth + 1))
  return Object.entries(v as Record<string, unknown>).some(([k, x]) => {
    const key = plainName(k)
    if (!/^[\x21-\x7e]+$/.test(key)) return true
    if (REACH_KEY.test(key) && filled(x)) return true
    return argsReach(x, depth + 1)
  })
}
/** a value that holds something (not empty, null, false or an empty list or object) */
function filled(v: unknown): boolean {
  if (v === null || v === undefined || v === '' || v === false) return false
  if (Array.isArray(v)) return v.some(filled)
  if (typeof v === 'object') return Object.values(v as Record<string, unknown>).some(filled)
  return true
}

/** A name or title holds a word or phrase that reaches people */
function reaches(s: string): boolean {
  const joined = s.toLowerCase().replace(/[^a-z0-9]+/g, '')
  return nameWords(s).some((x) => REACH_WORDS.has(x)) || REACH_PHRASES.some((p) => joined.includes(p))
}

/** A name's or title's non-send verb: its first word, or the second after a service prefix ("gmail_create_label"), and
 * no word in it that reaches people; null when not plain ASCII or not sure */
function verbOf(s: string | null | undefined): Exclude<ChangeAction, 'send'> | null {
  const p = plainName(s)
  if (!p || !/^[\x20-\x7e]+$/.test(p)) return null
  const w = nameWords(p)
  if (reaches(p)) return null
  const first = NON_SEND_VERBS[w[0] ?? '']
  if (first) return first
  return w.length > 2 && !Object.hasOwn(NON_SEND_VERBS, w[0]!) ? NON_SEND_VERBS[w[1]!] ?? null : null
}

/** A trusted manage_* tool's own action argument, among the non-send verbs only (never a send it picks itself) */
function manageAction(args: unknown): Exclude<ChangeAction, 'send'> | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null
  const v = (args as Record<string, unknown>).action
  if (typeof v !== 'string' || !/^[a-z_ -]{1,30}$/i.test(v.trim())) return null
  const w = nameWords(v.trim())
  return w.length === 1 ? NON_SEND_VERBS[w[0]!] ?? null : null
}

/**
 * What a call does, for the card's words. The default is **send**: the card says something else only when Trina is
 * sure nothing reaches anyone (docs/decisions/20261125-change-card-action-verb.md):
 * - the action is known: Trina's own list of the Google Workspace library's tools (a manage_* tool there by its own
 *   `action` argument, among the non-send actions only), else a non-send verb in a plain ASCII name or title with no
 *   word in name or title that reaches people (REACH_WORDS); never from the call's arguments alone;
 * - and the call's arguments name no one and nowhere to reach (argsReach), checked for every tool but a Gmail draft.
 * Anything else, a name or title not in plain ASCII included, is a send. An HTTP API request is not read here.
 */
export function changeAction(tool: { name: string; title?: string | null }, args?: unknown, o: { googleApp?: boolean } = {}): ChangeAction {
  const bare = tool.name.replace(/^.*__/, '')
  const google = o.googleApp && Object.hasOwn(GOOGLE_ACTIONS, bare) ? GOOGLE_ACTIONS[bare]! : null
  if (google === 'send') return 'send'
  if (google && GOOGLE_NO_SEND.has(bare)) return google === 'manage' ? 'send' : google
  const title = tool.title ? plainName(tool.title) : ''
  if (title && !/^[\x20-\x7e]+$/.test(title)) return 'send'
  let action: Exclude<ChangeAction, 'send'> | null
  if (google === 'manage') action = manageAction(args)
  else if (google) action = google
  else {
    if (title && reaches(title)) return 'send'
    const name = plainName(tool.name)
    if (!/^[\x21-\x7e]+$/.test(name) || reaches(name)) return 'send'
    action = verbOf(name) ?? verbOf(title)
  }
  if (!action) return 'send'
  return argsReach(args) ? 'send' : action
}
