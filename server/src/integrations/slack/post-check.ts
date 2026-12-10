// "Send to Slack" (send.ts) checks what the answer or file used (docs/SLACK.md). Who is in a Slack channel cannot be
// mapped to accounts here, so the audience is the whole team: every active account but the sender. The check is
// 대화방에 보내기's earlier one (chat/answer-share.ts provenanceChecker over the answer's branch: the files it read, the
// chat's read scope when it describes the answer, "not all known" otherwise). Memories do not count. A team connection
// or a shared Google Drive counts as not team-wide whoever its rules let use it. With nobody else on the team the
// channel still has people: the sender's own material and an answer not all known still count. The sender is told the
// places as they may look at them themselves (placeOf), never what is in them and never who cannot see them. Never
// sent: a confidential conversation (safe operations 1A) and an answer that read a room some member would see but for
// old answers hidden from them.
// "Post to channel" under a Slack question no longer uses this check: the asker's press posts it (docs/decisions/
// 20261210-answer-share-just-sends.md).
import type { AnswerSharePlace } from '@mycel/shared/api'
import type { AppContext } from '../../context'
import { branchUse, confirmMac, provenanceChecker, type BranchUse } from '../../chat/answer-share'
import { confidentialChat } from '../../safe-ops/confidential'
import { sourceKey } from '../../chat/read-scope'

/** What the notice names besides the shared places: the asker's own material, apart. */
export type OwnPlace = 'folder' | 'browser' | 'connection'
export interface PostCheck {
  /** never posted, not even after the notice: a confidential conversation, or old room answers hidden from someone */
  refused: 'confidential' | 'hidden' | null
  /** everything it used, every active member of the team may read now: posted at once */
  teamWide: boolean
  places: AnswerSharePlace[]
  own: OwnPlace[]
  /** more that is not named: a place the asker may not look at now, or not all of it is known */
  otherPlaces: boolean
  /** the key "Post anyway" carries: what the notice said, for this request and this asker */
  key: string
  /** the team's people who miss some of it (ids: inside the server only, counted for the notice) */
  missing: ReadonlySet<string>
}

/** "Send to Slack" (send.ts): the same check for a finished answer (`answer`) or one team file (`file`, a path the
 * sender may open), bound to the sender, the channel and the item. */
export async function sendCheck(ctx: AppContext, me: string, item: { kind: 'answer'; chatId: string; messageId: string } | { kind: 'file'; path: string }, channel: string): Promise<PostCheck> {
  const use: BranchUse = item.kind === 'answer' ? branchUse(ctx.db, item.chatId, item.messageId) : { answers: [], files: [{ path: item.path, sha256: null }], other: [], known: true, roomsUnseen: false }
  return useCheck(ctx, me, use, channel, item.kind === 'answer' ? item.chatId : null, { kind: 'slack.send', v: 1, userId: me, channel, item })
}

/** What `full` used, against every active member of the team but `me`. `channel`: the Slack conversation it goes to
 * (Slack messages read from it are seen there already); `chatId`: the chat of an answer (a confidential one is refused);
 * `bind`: what the key binds besides what the notice says. */
async function useCheck(ctx: AppContext, me: string, full: BranchUse, channel: string | null, chatId: string | null, bind: Record<string, unknown>): Promise<PostCheck> {
  const db = ctx.db
  // the whole team: every account that may read now, but the asker (a disabled or deleted account reads nothing)
  const audience = (db.query("SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL AND id <> ? ORDER BY id").all(me) as { id: string }[]).map((u) => u.id)
  // Slack messages it read (read.ts, the asker's own token): those of the conversation the answer is posted back to are
  // seen there already; any other conversation (another channel, a DM, a search result) is not team-wide, and is named
  // like a team connection. Neither goes through the team's file check (nobody here is known to see Slack content)
  const use = { ...full, other: full.other.filter((s) => s.type !== 'slack') }
  const slackElsewhere = full.other.filter((s) => s.type === 'slack' && s.id !== channel)
  const pc = provenanceChecker(ctx, me, audience, use.answers)
  const prov = await pc.of([use], new Set())
  // nobody else on the team (one account, or every other one disabled): the asker's own material and an answer not all
  // known are not team-wide either (the channel has people all the same)
  const alone = audience.length === 0
  const mineAt = (p: string) => { const [top, id] = p.split('/').filter(Boolean); return top === 'users' && id === me }
  const ownFiles = use.files.some((f) => mineAt(f.path))
  const ownUse = ownFiles || use.other.some((s) => (s.type === 'user' && s.id === me) || (s.type === 'name' && mineAt(s.path)))
  // a team connection or a shared Drive: not team-wide, whatever its rules (named by its name, as 대화방에 보내기 does)
  const outside = [...use.other.filter((s) => s.type === 'integration' || s.type === 'drive_share'), ...slackElsewhere]
  const places = new Map<string, AnswerSharePlace>()
  let otherPlaces = prov.otherPlaces
  let mine = false
  for (const p of prov.places) { if (p.kind === 'mine') mine = true; else places.set(JSON.stringify(p), p) }
  if (alone && ownUse) mine = true
  for (const s of outside) { const p = pc.placeOf(s); if (p) places.set(JSON.stringify(p), p); else otherPlaces = true }
  // the asker's own material by what it was (the app says "my folder" for all three): their folder, the in-app browser,
  // their personal connections (and personal Drive). Only when the check counted it
  const own = new Set<OwnPlace>()
  if (mine) {
    for (const s of use.other) if (s.type === 'user' && s.id === me) own.add(s.via === 'browser' ? 'browser' : s.via === 'connection' ? 'connection' : 'folder')
    if (!own.size || ownFiles) own.add('folder')
  }
  // (a member who would see a room it read but for old answers hidden from them: never posted)
  const hidden = prov.hidden
  const teamWide = !prov.unknown && !prov.roomsUnseen && prov.missing.size === 0 && !(alone && ownUse) && !outside.length && !hidden
  const ownList = (['folder', 'browser', 'connection'] as const).filter((k) => own.has(k))
  const placeList = [...places.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  const key = confirmMac(ctx, {
    ...bind,
    sources: prov.keys, outside: outside.map(sourceKey).sort(), places: placeList, own: ownList, otherPlaces, unknown: prov.unknown, hidden, alone,
  })
  const refused = chatId && confidentialChat(db, chatId) ? 'confidential' as const : hidden ? 'hidden' as const : null
  return { refused, teamWide, places: placeList, own: ownList, otherPlaces, key, missing: prov.missing }
}
