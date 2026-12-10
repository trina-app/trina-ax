// "No card after an explicit ask" for a change of who can open a team folder or a project (change_folder_access,
// change_project_members; docs/decisions/20261210-asks-person-already-asked.md, the owner 2026-12-10: "왜 더 못한
// 길로 계속 가는걸까?"). The share cards already skip when the person's own message asked for exactly that share
// (chat/share-with-person.ts, chat/share-folder.ts); these two asked every time, even after "add Mina to the Spring
// project". The same rules as the share skip: deterministic, from the asker's own typed words of this turn only (quoted
// lines left out, a "don't" fails it), never in a chat another person wrote in, with a guest among a shared chat's
// people, after a room read, in a scheduled run, Slack, a restricted or template run, a confidential chat, a message the
// app sent for them, after content someone else wrote (a page, a file shared with them) or in a tainted session, or
// while a waiting call runs again. The words must also ask for this very action and level (saysChange). A project or shared chat only the person wrote in counts as
// their own words, as in a private chat. The caller also checks that the same words name who and where. When unsure,
// the card stays. Korean and other non-Latin words as escapes (no Korean text outside the language tables).
import { askerMessageId } from './asked-in'
import { readRooms, withoutQuoteLines } from './read-rooms'
import { TYPED_COLS, typedText, type TypedRow } from './typed-text'
import { actionOff, guestInShared, ownWords, saysDont } from './shared-actions'
import type { TurnExec } from './turn'

const re = (parts: string[]) => new RegExp(parts.join('|'), 'iu')
// Korean request endings after a verb stem (shared-actions.ts ASK_END): 줘, 주세요, 주시겠, 주십시오, 달라
const ASK_END = '\\s?(?:\\uC918|\\uC8FC\\uC138\\uC694|\\uC8FC\\uC2DC\\uACA0|\\uC8FC\\uC2ED\\uC2DC\\uC624|\\uB2EC\\uB77C)'
/** a request to give access or add a member: 추가/초대/공유/부여/허용 해줘, 넣어줘, 권한(을) 줘; give, grant, add, invite,
 * share … with; id, es alike; ja 追加して, 招待して, 付与して, 共有して, 入れて; zh 添加, 加入, 邀请, 授予, 共享. No word that
 * is as often about something else (make, let, put, change, take, da): "make a summary of "Archive" for Bob" asks nothing */
export const ADD_ASK = re([
  `(?:\\uCD94\\uAC00|\\uCD08\\uB300|\\uACF5\\uC720|\\uBD80\\uC5EC|\\uD5C8\\uC6A9)\\s?\\uD574${ASK_END}`,
  `\\uB123\\uC5B4${ASK_END}`,
  `\\uAD8C\\uD55C\\s?(?:\\uC744|\\uB97C)?\\s?(?:\\uC918|\\uC8FC\\uC138\\uC694|\\uB4DC\\uB824|\\uB2EC\\uB77C)`,
  '\\b(?:give|grant|add|invite)\\b', '\\bshare\\b[^\\n]{0,80}\\bwith\\b',
  '\\b(?:tambahkan|berikan|undang|bagikan)\\b',
  '\\b(?:a\\u00F1ade|agrega|invita|comparte|dale acceso|da acceso)\\b',
  // ja: 追加して, 招待して, 付与して, 共有して, 入れて
  '\\u8FFD\\u52A0\\u3057\\u3066', '\\u62DB\\u5F85\\u3057\\u3066', '\\u4ED8\\u4E0E\\u3057\\u3066', '\\u5171\\u6709\\u3057\\u3066', '\\u5165\\u308C\\u3066',
  // zh: 添加, 加入, 邀请, 授予, 共享
  '\\u6DFB\\u52A0', '\\u52A0\\u5165', '\\u9080\\u8BF7', '\\u6388\\u4E88', '\\u5171\\u4EAB',
])
/** a request to take access away or remove a member: 빼줘, 제거/삭제 해줘; remove, revoke, kick, take … off / out; id, es,
 * ja, zh alike */
export const REMOVE_ASK = re([
  `\\uBE7C${ASK_END}`, `(?:\\uC81C\\uAC70|\\uC0AD\\uC81C)\\s?\\uD574${ASK_END}`,
  '\\b(?:remove|revoke|kick)\\b', '\\btake\\b[^\\n.]{0,60}\\b(?:off|out)\\b',
  '\\b(?:hapus|keluarkan)\\b', '\\b(?:quita|elimina|saca)\\b',
  '\\u5916\\u3057\\u3066', '\\u524A\\u9664\\u3057\\u3066', '\\u79FB\\u9664', '\\u5220\\u9664', '\\u8E22\\u51FA',
])
/** a request to change a level: 바꿔줘, 변경해줘; change, switch, set, make, upgrade, downgrade; ubah, cambia; 変更して; 改为,
 * 改成 (with the level word: saysChange) */
export const CHANGE_ASK = re([
  `\\uBC14\\uAFD4${ASK_END}`, `\\uBCC0\\uACBD\\s?\\uD574${ASK_END}`,
  '\\b(?:change|switch|set|make|upgrade|downgrade|ubah|cambia)\\b', '\\u5909\\u66F4\\u3057\\u3066', '\\u6539\\u4E3A', '\\u6539\\u6210',
])
/** the edit level in words: edit, editor, modify; 편집, 수정; editar, edición; 編集; 编辑. "write", "writer" and 쓰기 only
 * next to an access word (WRITE_ACCESS): "give Bob access to Archive so he can write the summary" asks for no edit level */
export const EDIT_WORD = re(['\\b(?:edit|editor|editing|modify|editar|edici\\u00F3n)\\b', '\\uD3B8\\uC9D1', '\\uC218\\uC815', '\\u7DE8\\u96C6', '\\u7F16\\u8F91'])
/** "write" as a level: write access / permission / rights / role / level, access or permission to write, (as a) writer;
 * 쓰기 권한 */
export const WRITE_ACCESS = re([
  '\\b(?:write|writer)\\s+(?:access|permissions?|rights?|role|level|privileges?)\\b',
  '\\b(?:access|permissions?|rights?|privileges?)\\s+(?:to|for)\\s+write\\b', '\\bas\\s+(?:an?\\s+)?writer\\b',
  '\\uC4F0\\uAE30\\s?\\uAD8C\\uD55C',
])
/** the view level in words: view, viewer, read, see; 보기, 읽기, 열람; lihat, ver, lectura; 閲覧; 查看 */
export const VIEW_WORD = re(['\\b(?:view|viewer|read|reader|see|lihat|ver|lectura|only)\\b', '\\uBCF4\\uAE30', '\\uC77D\\uAE30', '\\uC5F4\\uB78C', '\\u95B2\\u89A7', '\\u67E5\\u770B'])
const ACCESS_ASK = re([ADD_ASK.source, REMOVE_ASK.source, CHANGE_ASK.source])

/** The words a person's message asks for an access or members change: a request form and no "don't" (pure). */
export function asksAccessChange(said: string): boolean {
  const own = ownWords(withoutQuoteLines(said ?? ''))
  return !!own.trim() && ACCESS_ASK.test(own) && !saysDont(own)
}

/**
 * Do the person's words (`said`: explicitChangeWords) ask for this very change (pure)? An add needs an add word, a
 * removal a remove word, a level change a change word with the level; the level of an add or change must be the one
 * typed: edit only with an edit word and no view word, view with no edit word ("view access" never lets an edit
 * through). Fails closed.
 */
export function saysChange(said: string, action: 'add' | 'remove' | 'change', access?: 'view' | 'edit'): boolean {
  if (action === 'remove') return REMOVE_ASK.test(said)
  if (!(action === 'add' ? ADD_ASK : CHANGE_ASK).test(said)) return false
  const edit = EDIT_WORD.test(said) || WRITE_ACCESS.test(said), view = VIEW_WORD.test(said)
  if (access === 'edit') return edit && !view
  if (action === 'change' && !view) return false
  return !edit
}

type Kind = 'add' | 'remove' | 'change'
const KIND_ASK: Record<Kind, RegExp> = { add: ADD_ASK, remove: REMOVE_ASK, change: CHANGE_ASK }
/** a clause's end inside a sentence: , ; and, then, also, plus; dan, lalu; y, e; 그리고; 、，；; 和, 然后 */
const CLAUSE_END = /[,;\u3001\uFF0C\uFF1B]+|\s(?:and|then|also|plus|dan|lalu|y|e)\s|\uADF8\uB9AC\uACE0|\u548C|\u7136\u540E/giu
/** a sentence's end: . ! ? a new line, 。！？ (Korean endings 요. 다. 고요? end in one of them): nothing joins across it */
const SENTENCE_END = /[!?\n\u3002\uFF01\uFF1F]+|\.(?=\s|$)/gu
/** a person left out, the words before it: 빼고, 말고, 대신(에), 제외하고 ("Erin Yoo는 빼고 Bob Lee 추가해줘") */
const LEFT_OUT_BEFORE = /\uBE7C\uACE0|\uB9D0\uACE0|\uB300\uC2E0(?:\uC5D0)?|\uC81C\uC678\uD558\uACE0/gu
/** a person left out, the words after it: instead of, except, rather than, but not, not ("add Bob, not Erin") */
const LEFT_OUT_AFTER = /\b(?:instead\s+of|except(?:\s+for)?|rather\s+than|but\s+not|not)\b/giu

type Piece = { start: number; end: number; out: boolean; /** a sentence ends right before it */ fresh: boolean }

/** The person's words cut at the clause and sentence ends and the left-out words, each piece with whether it is left
 * out and whether a sentence ends before it. */
function pieces(said: string): Piece[] {
  const cuts: { at: number; end: number; outBefore: boolean; outAfter: boolean; hard: boolean }[] = []
  for (const m of said.matchAll(CLAUSE_END)) cuts.push({ at: m.index!, end: m.index! + m[0].length, outBefore: false, outAfter: false, hard: false })
  for (const m of said.matchAll(SENTENCE_END)) cuts.push({ at: m.index!, end: m.index! + m[0].length, outBefore: false, outAfter: false, hard: true })
  for (const m of said.matchAll(LEFT_OUT_BEFORE)) cuts.push({ at: m.index!, end: m.index! + m[0].length, outBefore: true, outAfter: false, hard: false })
  for (const m of said.matchAll(LEFT_OUT_AFTER)) cuts.push({ at: m.index!, end: m.index! + m[0].length, outBefore: false, outAfter: true, hard: false })
  cuts.sort((a, b) => a.at - b.at)
  const out: Piece[] = []
  let from = 0
  let nextOut = false
  let fresh = true
  for (const c of cuts) {
    if (c.at < from) { if (c.hard) fresh = true; continue }
    out.push({ start: from, end: c.at, out: nextOut || c.outBefore, fresh })
    nextOut = c.outAfter
    fresh = c.hard
    from = c.end
  }
  out.push({ start: from, end: said.length, out: nextOut, fresh })
  // (an empty piece passes its sentence end on to the next one)
  const kept: Piece[] = []
  let carry = false
  for (const p of out) {
    if (!said.slice(p.start, p.end).trim()) { carry ||= p.fresh; continue }
    kept.push({ ...p, fresh: p.fresh || carry })
    carry = false
  }
  return kept
}

/** The words that leave someone out ("Erin Yoo는 빼고", "instead of Erin", "not Erin"): a person named there never skips
 * the card (pure). */
export function leftOutPart(said: string): string {
  return pieces(said).filter((p) => p.out).map((p) => said.slice(p.start, p.end)).join('\n')
}

/**
 * The clauses of the person's words that ask for `action` (pure). The words are cut at clause ends ("," "and" 그리고 …),
 * sentence ends and the words that leave someone out (빼고, 말고, 대신, instead of, except, rather than, not: those
 * pieces are no clause at all, leftOutPart). A piece with no request word belongs to the clause before it in the same
 * sentence ("add Mina and Joon to "Archive"" is one clause); one before any request word, or after a sentence end, to
 * none ("Mina, Joon 추가해줘": Mina gets the card). A clause counts for `action`
 * when it holds its word and no word of another kind of `kinds` the message asks for: so a name and a place count for
 * the action next to them ("remove Mina and add Joon" never adds Mina). The caller looks for the person and the place in
 * one clause.
 */
export function clausesFor(said: string, action: Kind, kinds: readonly Kind[] = ['add', 'remove', 'change']): string[] {
  const present = kinds.filter((k) => KIND_ASK[k].test(said))
  if (!present.includes(action)) return []
  return groupsOf(said, present).filter((c) => KIND_ASK[action].test(c) && present.every((k) => k === action || !KIND_ASK[k].test(c)))
}

/** Every piece of the person's words (clausesFor's cut, a left-out one and one with no request word too), for "does the
 * message name another place anywhere" (pure). */
export function allClauses(said: string): string[] {
  return pieces(said).map((p) => said.slice(p.start, p.end).trim())
}

function groupsOf(said: string, present: readonly Kind[]): string[] {
  const asks = (p: Piece) => present.some((k) => KIND_ASK[k].test(said.slice(p.start, p.end)))
  // a piece without a request word joins the clause right before it in the same sentence (after a comma, "and",
  // 그리고: "add Mina and Joon to "Archive""), never across a sentence end ("remove Bob Lee. Erin Yoo is on holiday, add
  // Carol": Erin is in no clause; re-review of #1363), never a left-out piece between, and never forward: a piece
  // before any request word of its sentence is in no clause
  const groups: Piece[] = []
  let open = false
  for (const p of pieces(said)) {
    if (p.out) { open = false; continue }
    if (asks(p)) { groups.push({ ...p }); open = true; continue }
    if (open && !p.fresh) groups[groups.length - 1]!.end = p.end
    else open = false
  }
  return groups.map((g) => said.slice(g.start, g.end).trim())
}

/** The clauses of `action` as one text (clausesFor), '' when none. */
export function actionPart(said: string, action: Kind, kinds: readonly Kind[] = ['add', 'remove', 'change']): string {
  return clausesFor(said, action, kinds).join('\n')
}

/** a place in a clause: quotation marks, a path, "to / in / on / into / from / under X" (not a level: "to edit"), X에 /
 * X에서 / X 폴더 (not 에게), ke / di / dari X, en X. A clause with none may take the folder the message names elsewhere,
 * when it names exactly one (the caller) */
export const PLACE_IN_CLAUSE = re([
  '["\'\u201C\u201D\u2018\u2019\u00AB\u00BB\u300C\u300D\u300E\u300F`]', '\\S/\\S',
  '\\b(?:to|in|on|into|from|under|inside)\\s+(?!(?:edit|editor|editing|view|viewer|read|reader|write|writer|be|have|see|open|access)\\b)\\S',
  '\\S(?:\\uC5D0\\uC11C|\\uC5D0(?!\\uAC8C))(?=\\s|$|[,.!?])', '\\s?\\uD3F4\\uB354',
  '\\b(?:ke|di|dari|en)\\s+\\S',
])

/**
 * Did the person's words ask for this change for this person in this place (pure)? Someone they leave out never; else a
 * clause of this action (clausesFor) that asks for it at this level (saysChange), names them (`namesWho`) and names the
 * place (`namesPlace`); a clause that names no place takes the one the message names, when that is the only place it
 * names ("remove the finance group from "Archive" and give Bob view access"; never "… and give Bob view access to
 * "Plans"": independent review of #1363). Fails closed.
 */
export function askedInClause(said: string, action: Kind, access: 'view' | 'edit' | undefined, namesWho: (text: string) => boolean, namesPlace: (text: string) => boolean): boolean {
  const out = leftOutPart(said)
  if (out && namesWho(out)) return false
  const only = namesPlace(said) && allClauses(said).every((c) => !PLACE_IN_CLAUSE.test(c) || namesPlace(c))
  return clausesFor(said, action).some((c) => saysChange(c, action, access) && namesWho(c) && (namesPlace(c) || (only && !PLACE_IN_CLAUSE.test(c))))
}

export type ChangeExec = Pick<TurnExec, 'restricted' | 'templateRun' | 'spec' | 'rt' | 'shared' | 'otherAuthors' | 'roomsSeen'>
  & Partial<Pick<TurnExec, 'alwaysPlace' | 'guestAmong' | 'askedIn' | 'othersWords' | 'tainted'>>

/**
 * The asker's own typed words of this turn when they may skip an access or members card: nobody else's words could
 * have asked for the change (see the head of this file) and the words ask for one (asksAccessChange). null: the card
 * stays. The caller checks that these words name who and where. Fails closed.
 */
export function explicitChangeWords(exec: ChangeExec): string | null {
  try {
    // (content someone else wrote, a page, a file shared with the person, or a tainted session: its words could have
    // asked for the change; the card shows it then, security review of #1347)
    if (exec.askedIn || exec.otherAuthors || exec.othersWords || exec.tainted || guestInShared(exec) || readRooms(exec) || actionOff(exec, null)) return null
    const m = exec.rt.db.query(`SELECT ${TYPED_COLS('m')}, m.auto_sent AS auto_sent FROM messages m WHERE m.id = ?`).get(askerMessageId(exec)) as (TypedRow & { auto_sent: number | null }) | null
    if (!m || m.auto_sent) return null
    // only what the person typed (chat/typed-text.ts: never the AI's question on a card answer), quoted lines left out
    const said = ownWords(withoutQuoteLines(typedText(m)))
    return asksAccessChange(said) ? said : null
  } catch { return null }
}
