// "No card after an explicit ask" for a change of who can open a team folder or a project (change_folder_access,
// change_project_members; docs/decisions/20261210-asks-person-already-asked.md, the owner 2026-12-10: "왜 더 못한
// 길로 계속 가는걸까?"). The share cards already skip when the person's own message asked for exactly that share
// (chat/share-with-person.ts, chat/share-folder.ts); these two asked every time, even after "add Mina to the Spring
// project". The same rules as the share skip: deterministic, from the asker's own typed words of this turn only (quoted
// lines left out, a "don't" fails it), never in a chat another person wrote in, with a guest among a shared chat's
// people, after a room read, in a scheduled run, Slack, a restricted or template run, a confidential chat, a message the
// app sent for them, or while a waiting call runs again. A project or shared chat only the person wrote in counts as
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
/** a request to add, remove, invite, give or change access: 추가/제거/삭제/초대/공유/변경/부여/허용 해줘, 넣어줘, 빼줘,
 * 바꿔줘, 열어줘, 올려줘, 권한(을) 줘; add, remove, give, grant, invite, share, let, take … off, revoke, change, make; id, es
 * alike; ja 追加して, 招待して, 外して …; zh 添加, 加入, 移除, 邀请 … */
export const ACCESS_ASK = re([
  `(?:\\uCD94\\uAC00|\\uC81C\\uAC70|\\uC0AD\\uC81C|\\uCD08\\uB300|\\uACF5\\uC720|\\uBCC0\\uACBD|\\uBD80\\uC5EC|\\uD5C8\\uC6A9)\\s?\\uD574${ASK_END}`,
  `(?:\\uB123\\uC5B4|\\uBE7C|\\uBC14\\uAFD4|\\uC5F4\\uC5B4|\\uC62C\\uB824)${ASK_END}`,
  `\\uAD8C\\uD55C\\s?(?:\\uC744|\\uB97C)?\\s?(?:\\uC918|\\uC8FC\\uC138\\uC694|\\uB4DC\\uB824|\\uB2EC\\uB77C)`,
  '\\b(?:add|remove|give|grant|invite|share|let|take|kick|revoke|change|make|put|include|drop)\\b',
  '\\b(?:tambahkan|tambah|hapus|beri|berikan|undang|keluarkan|bagikan|ubah)\\b',
  '\\b(?:a\\u00F1ade|a\\u00F1adir|agrega|agregar|quita|quitar|elimina|eliminar|da|dale|dar|invita|invitar|comparte|compartir|cambia|cambiar)\\b',
  // ja: 追加して, 招待して, 外して, 削除して, 付与して, 共有して, 変更して, 入れて
  '\\u8FFD\\u52A0\\u3057\\u3066', '\\u62DB\\u5F85\\u3057\\u3066', '\\u5916\\u3057\\u3066', '\\u524A\\u9664\\u3057\\u3066', '\\u4ED8\\u4E0E\\u3057\\u3066', '\\u5171\\u6709\\u3057\\u3066', '\\u5909\\u66F4\\u3057\\u3066', '\\u5165\\u308C\\u3066',
  // zh: 添加, 加入, 移除, 邀请, 授予, 共享, 删除, 踢出
  '\\u6DFB\\u52A0', '\\u52A0\\u5165', '\\u79FB\\u9664', '\\u9080\\u8BF7', '\\u6388\\u4E88', '\\u5171\\u4EAB', '\\u5220\\u9664', '\\u8E22\\u51FA',
])

/** The words a person's message asks for an access or members change: the request form and no "don't" (pure). */
export function asksAccessChange(said: string): boolean {
  const own = ownWords(withoutQuoteLines(said ?? ''))
  return !!own.trim() && ACCESS_ASK.test(own) && !saysDont(own)
}

export type ChangeExec = Pick<TurnExec, 'restricted' | 'templateRun' | 'spec' | 'rt' | 'shared' | 'otherAuthors' | 'roomsSeen'>
  & Partial<Pick<TurnExec, 'alwaysPlace' | 'guestAmong' | 'askedIn'>>

/**
 * The asker's own typed words of this turn when they may skip an access or members card: nobody else's words could
 * have asked for the change (see the head of this file) and the words ask for one (asksAccessChange). null: the card
 * stays. The caller checks that these words name who and where. Fails closed.
 */
export function explicitChangeWords(exec: ChangeExec): string | null {
  try {
    if (exec.askedIn || exec.otherAuthors || guestInShared(exec) || readRooms(exec) || actionOff(exec, null)) return null
    const m = exec.rt.db.query(`SELECT ${TYPED_COLS('m')}, m.auto_sent AS auto_sent FROM messages m WHERE m.id = ?`).get(askerMessageId(exec)) as (TypedRow & { auto_sent: number | null }) | null
    if (!m || m.auto_sent) return null
    // only what the person typed (chat/typed-text.ts: never the AI's question on a card answer), quoted lines left out
    const said = ownWords(withoutQuoteLines(typedText(m)))
    return asksAccessChange(said) ? said : null
  } catch { return null }
}
