// delete_files (docs/DECISIONS.md "AI가 휴지통으로 옮기기"): the AI moves files and folders to the team trash, exactly as
// the Files screen's delete does (TeamFiles.remove, never FileService.deleteFile). Since 2026-12-01 (docs/decisions/
// 20261201-undo-not-cards.md, like Claude Code: ask only before what cannot be taken back) a move to the trash runs at
// once, with no card: the step under the answer has Undo (every item back from the trash, Step.trashed) and the AI says
// until when it can be restored on Files › Trash. The server's card stays only (a) for a delete that cannot be brought
// back (a guest's own folder: nobody can restore it) and (b) in a chat that holds other people's words (a room read, a
// side chat, a quoted message, a file someone shared: chat/read-rooms.ts; another person wrote in the chat), where
// their words may have asked for it; the room line leads that card. The person's own "Always allow" for deletes is
// final on it (Rule A). Refused up front, before anything moves, in a scheduled run (unless that Always), an approved
// template run, a Slack thread, a confidential chat, a draft or judge chat, and for a sub-agent; a guest's turn in a
// shared chat keeps to the AI's own files. The card shows exactly what goes: every path in full, the files in each
// folder, the other people whose files these are (as the file history names them), how many people lose them and how
// many of those cannot restore them (that number only for the owner and admins), and the purge date of the team's trash
// setting. Every move is bound to the plan (TeamFiles.planAiTrash: every entry on disk, who reads and writes it, the
// trash setting), checked again around the move itself. After a "no" on a card no delete runs in that answer. One audit
// row per call.
import { internalWhy } from '../tools/internal-error'
import { grantOnly, seenWhy, SHARED_FILE_SOURCE } from './grant-reads'
import { tr } from './i18n'
import { placeWords } from './place-words'
import { DeleteFilesInput, uuidv7 } from '@mycel/shared'
import type { Locale, TurnRequest } from '@mycel/shared/api'
import { fillPlurals } from '@mycel/shared/plural'
import { z } from 'zod'
import { audit } from '../admin/audit'
import { teamTimeZone } from '../admin/settings'
import { ToolError } from '../policy/errors'
import { zonedDay } from '../system/time-zone'
import { confidentialChat } from '../safe-ops/confidential'
import { componentC } from '../team-files/component'
import type { AiTrashPlan } from '../team-files/service'
import { neutralizeTags } from './prompt'
import { isGuestUser } from '../credentials/guest-ai'
import { readRooms } from './read-rooms'
import type { Tool } from './tools'
import type { TurnExec } from './turn'
import { alwaysHere, withAlways } from './always-allow'
import { emptyFolderMadeHere, ownHistory, ownMade, OWN_TRASH_MAX_ENTRIES } from './own-files'

export const DELETE_FILES_TOOL = 'delete_files'

export const DELETE_FILES_DESCRIPTION = 'Move files or folders of the team drive to the team trash, only when the user asked you to delete them, or to clean up files you made yourself in this chat (downloads, tools, previews that should not have gone into a team folder). ' +
  'It runs at once, with no card: nothing is deleted for good (the trash keeps them for the team\'s set number of days), the step under your answer has Undo, and the result says until when they can be restored. Files you made yourself in this chat, which nobody else changed, go up to 50,000 files and folders per call. ' +
  'Give their full paths, all of them in one call when several go. The user confirms on a card first only when the files cannot be brought back (a guest\'s own folder) or this chat holds other people\'s words (a team chat room, someone else\'s message or shared file); that card lists every item, whose files they are, who loses them and until when they can be restored. ' +
  'Not for top-level folders, group, project or rule folders, skill folders, other people\'s folders or chat attachments; at most 200 files and folders per call, counted inside folders, for anything else.'

const t = (ko: string, en: string, id: string, ja: string, es: string, zh: string): Record<Locale, string> => ({ ko, en, id, ja, es, zh })
export const DELETE_TEXT = {
  ask: t('AI가 {n}개 항목을 휴지통으로 옮기려고 해요.', 'The AI wants to move {n, plural, one {# item} other {# items}} to the trash.', 'AI ingin memindahkan {n} item ke tempat sampah.', 'AIが{n}個の項目をゴミ箱に移動しようとしています。', 'La IA quiere mover {n, plural, one {# elemento} other {# elementos}} a la papelera.', 'AI想把{n, plural, one {#项} other {#项}}移到回收站。'),
  inside: t('폴더 안까지 모두 파일 {files}개예요.', 'With what is inside the folders, that is {files, plural, one {# file} other {# files}}.', 'Termasuk isi folder, totalnya {files} berkas.', 'フォルダーの中身を含めて、ファイルは全部で{files}個です。', 'Con el contenido de las carpetas, son {files, plural, one {# archivo} other {# archivos}}.', '算上文件夹里的内容，共{files, plural, one {#个文件} other {#个文件}}。'),
  others: t('다른 사람이 만들거나 고친 파일도 들어 있어요: {names}.', 'It includes files made or changed by {names}.', 'Termasuk berkas yang dibuat atau diubah oleh {names}.', 'ほかの人が作成・変更したファイルも含まれます: {names}。', 'Incluye archivos creados o cambiados por {names}.', '其中有{names}创建或修改的文件。'),
  lost: t('지금 볼 수 있는 다른 {n}명이 더 이상 볼 수 없어요.', '{n, plural, one {# other person} other {# other people}} who can see {count, plural, one {it} other {them}} now will no longer be able to.', '{n} orang lain yang kini bisa melihatnya tidak akan bisa lagi.', '{count, plural, one {この項目} other {これらの項目}}を現在閲覧できるほかの{n}人が閲覧できなくなります。', '{n, plural, one {# otra persona que ahora puede} other {# otras personas que ahora pueden}} {count, plural, one {verlo} other {verlos}} {n, plural, one {dejará} other {dejarán}} de tener acceso.', '现在能看到{count, plural, one {它} other {它们}}的{n, plural, one {#位其他人} other {#位其他人}}将无法再看到。'),
  noRestore: t('그중 {n}명은 쓰기 권한이 없어 휴지통에서도 볼 수 없고 되살릴 수 없어요.', '{n, plural, one {# of them has} other {# of them have}} no write access, so cannot see {count, plural, one {it} other {them}} in the trash or restore {count, plural, one {it} other {them}}.', '{n} di antaranya tidak punya akses tulis, jadi tidak bisa melihatnya di tempat sampah atau memulihkannya.', 'そのうち{n}人は書き込み権限がないため、ゴミ箱でも{count, plural, one {この項目} other {これらの項目}}を閲覧・復元できません。', '{n, plural, one {# de ellas no tiene} other {# de ellas no tienen}} permiso de escritura, así que no {n, plural, one {puede} other {pueden}} {count, plural, one {verlo} other {verlos}} en la papelera ni {count, plural, one {restaurarlo} other {restaurarlos}}.', '其中{n, plural, one {#人} other {#人}}没有写入权限，因此无法在回收站里看到或恢复{count, plural, one {它} other {它们}}。'),
  /** what the person reads instead of noRestore unless they may see who can write it (AiTrashPlan.writersShown) */
  noRestoreRule: t('쓰기 권한이 없는 사람은 휴지통에서도 볼 수 없고 되살릴 수 없어요.', 'People without write access cannot see {count, plural, one {it} other {them}} in the trash or restore {count, plural, one {it} other {them}}.', 'Orang tanpa akses tulis tidak bisa melihatnya di tempat sampah atau memulihkannya.', '書き込み権限がない人は、ゴミ箱でも{count, plural, one {この項目} other {これらの項目}}を閲覧・復元できません。', 'Quien no tiene permiso de escritura no puede {count, plural, one {verlo} other {verlos}} en la papelera ni {count, plural, one {restaurarlo} other {restaurarlos}}.', '没有写入权限的人无法在回收站里看到或恢复{count, plural, one {它} other {它们}}。'),
  until: t('{date}까지 휴지통에서 되살릴 수 있어요. 관리자는 그 전에 휴지통을 비울 수 있어요.', 'It can be restored from the trash until {date}. An admin can empty the trash before then.', 'Bisa dipulihkan dari tempat sampah sampai {date}. Admin bisa mengosongkan tempat sampah sebelum itu.', '{date}までゴミ箱から復元できます。管理者はそれより前にゴミ箱を空にできます。', 'Se puede restaurar desde la papelera hasta el {date}. Un administrador puede vaciar la papelera antes.', '在{date}之前都可以从回收站恢复。管理员可能会提前清空回收站。'),
  /** a guest's card (docs/DECISIONS.md "Guests: only what they were invited to"): a guest has no Files screen or trash of
   * their own, and nobody but them can write their own folder, so nobody can bring those files back */
  untilGuestProject: t('프로젝트 파일은 이 프로젝트 파일을 고칠 수 있는 사람이 {date}까지 되살릴 수 있어요.', 'People who can change the project\'s files can bring project files back until {date}.', 'Orang yang bisa mengubah berkas proyek ini bisa memulihkan berkas proyek sampai {date}.', 'プロジェクトのファイルは、このプロジェクトのファイルを変更できる人が{date}まで復元できます。', 'Quienes pueden cambiar los archivos del proyecto pueden recuperar los archivos del proyecto hasta el {date}.', '能修改项目文件的人可以在{date}之前恢复项目文件。'),
  untilGuestOwn: t('내 폴더의 파일은 되살릴 수 없어요.', 'Files from your own folder can\'t be brought back.', 'Berkas dari folder Anda sendiri tidak bisa dipulihkan.', '自分のフォルダーのファイルは復元できません。', 'Los archivos de su propia carpeta no se pueden recuperar.', '你自己文件夹里的文件无法恢复。'),
  confirm: t('휴지통으로 옮길까요?', '{count, plural, one {Move it to the trash?} other {Move them to the trash?}}', 'Pindahkan ke tempat sampah?', '{count, plural, one {ゴミ箱に移動しますか？} other {ゴミ箱に移動しますか？}}', '{count, plural, one {¿Moverlo a la papelera?} other {¿Moverlos a la papelera?}}', '{count, plural, one {要移到回收站吗？} other {要移到回收站吗？}}'),
  items: t('휴지통으로 옮길 항목', 'Items to move to the trash', 'Item yang dipindahkan ke tempat sampah', 'ゴミ箱に移動する項目', 'Elementos que irán a la papelera', '要移到回收站的项目'),
  files: t('파일 {n}개', '{n, plural, one {# file} other {# files}}', '{n} berkas', 'ファイル{n}個', '{n, plural, one {# archivo} other {# archivos}}', '{n, plural, one {#个文件} other {#个文件}}'),
  folders: t('폴더 {n}개', '{n, plural, one {# folder} other {# folders}}', '{n} folder', 'フォルダー{n}個', '{n, plural, one {# carpeta} other {# carpetas}}', '{n, plural, one {#个文件夹} other {#个文件夹}}'),
  othersLabel: t('만들거나 고친 다른 사람', 'Made or changed by others', 'Dibuat atau diubah orang lain', '作成・変更したほかの人', 'Creado o cambiado por otras personas', '由其他人创建或修改'),
  yes: t('휴지통으로 옮기기', 'Move to trash', 'Pindahkan ke tempat sampah', 'ゴミ箱に移動', 'Mover a la papelera', '移到回收站'),
  no: t('하지 않기', 'Don’t', 'Jangan', '実行しない', 'No hacerlo', '不要'),
  /** where the person restores it (web/src/i18n files.title › files.trash) */
  where: t('파일 › 휴지통', 'Files › Trash', 'File › Sampah', 'ファイル › ゴミ箱', 'Archivos › Papelera', '文件 › 回收站'),
}
const fill = (s: string, v: Record<string, string | number>, L: Locale) => fillPlurals(s, v, L).replace(/\{(\w+)\}/g, (_, k) => String(v[k]))
const DAY = 86_400_000

/** The refusals, with what did not happen, why, and what the person can do instead (English: the AI tells the person). */
const NONE = 'Nothing was moved to the trash'
const SCREEN = 'they can delete it themselves on the Files screen (it goes to the trash there too)'
/** ...for a guest, who has no Files screen */
const GUEST_SCREEN = 'they can ask again in a chat of their own (for project files, the project\'s people who can change them can also delete them)'
export const DELETE_REFUSAL = {
  scheduled: `${NONE}: a scheduled run has nobody to confirm the delete card. Tell the user ${SCREEN}, or to ask in a chat, where they confirm on a card.`,
  template: `${NONE}: an approved scheduled template only reads its folder and writes reports. Tell the user ${SCREEN}.`,
  shared: `${NONE}: in a shared chat a guest's AI puts in the trash only files it made itself in this chat for this user (nobody else changed them), and these are not all such files. Tell the user to ask in their own AI chat, or that ${GUEST_SCREEN}.`,
    roomsSeen: `${NONE}: this is a scheduled run, and this chat holds messages from the user's team chat rooms or quotes another person's message (other people's words): a delete then needs the user's yes on its card, which a scheduled run cannot show. Tell the user to ask in a chat, or that ${SCREEN}.`,
  sharedFile: `${NONE}: this is a scheduled run, and this chat read ${SHARED_FILE_SOURCE}: a delete then needs the user's yes on its card, which a scheduled run cannot show. Tell the user to ask in a chat, or that ${SCREEN}.`,
  slack: `${NONE}: the AI does not delete files in a chat asked from Slack. Tell the user to ask in the app's AI chat, or that ${SCREEN}.`,
  confidential: `${NONE}: the AI does not delete files in a confidential chat. Tell the user ${SCREEN}.`,
  restricted: `${NONE}: this chat has no file tools.`,
  subagent: `${NONE}: only the main assistant deletes, after the user confirms on a card. Put what should be deleted in your report; the assistant asks the user.`,
  declined: `${NONE}: the user said no to a delete earlier in this answer, so no more deletes are asked in it. Do not delete these another way (no move into another folder, no overwrite with empty content); ask the user what they want.`,
  busy: `${NONE}: another card is waiting for the user's answer, and a delete card is asked only when nothing else is open. Wait for that answer, then ask again with one call.`,
} as const
export type DeleteRefusal = keyof typeof DELETE_REFUSAL
/** The refusals the AI's own files of this chat go past (chat/own-files.ts): who could ask and who is there to confirm.
 * A restricted, template or confidential chat, a sub-agent, a declined or busy card keep theirs. */
export const OWN_OVERRIDES: ReadonlySet<DeleteRefusal> = new Set(['shared', 'scheduled', 'roomsSeen', 'sharedFile', 'slack'])

/** What delete_files needs of the chat turn (chat/turn.ts TurnExec): narrow, so the rules here are tested on their own. */
export type DeleteExec = Pick<TurnExec, 'spec' | 'shared' | 'restricted' | 'templateRun' | 'roomsSeen' | 'otherAuthors' | 'fromSlack' | 'files' | 'rt' | 'waitForPerson' | 'openRequests' | 'livePrincipal'> & Partial<Pick<TurnExec, 'alwaysPlace' | 'callNow' | 'patchToolStep'>>

/** Why delete_files is refused in this turn whatever is asked, or null: only the person's own chat, with them there. */
export function deleteFilesRefusal(exec: Pick<DeleteExec, 'spec' | 'shared' | 'restricted' | 'templateRun' | 'roomsSeen' | 'otherAuthors' | 'fromSlack' | 'rt'> & Partial<Pick<TurnExec, 'alwaysPlace' | 'files'>>): DeleteRefusal | null {
  if (exec.restricted) return 'restricted'
  if (exec.templateRun) return 'template'
  // a scheduled run has nobody to answer the card: only the person's own "Always allow" for deletes lets it go on (owner 2026-11-14)
  // confidential before scheduled and shared: a confidential chat always says 'confidential', which the AI's own files
  // never go past (OWN_OVERRIDES); review of the TC-7332 fix
  if (confidentialChat(exec.rt.db, exec.spec.chatId)) return 'confidential'
  const always = alwaysHere(exec.alwaysPlace?.(), 'delete_files') === 'on'
  if (exec.spec.clientKind === 'schedule' && !always) return 'scheduled'
  // a shared chat, or a chat other people write in: as in the person's own chat, the card every time (only they see it,
  // with every path; docs/decisions/20261126-shared-chat-everything.md); their own Always for deletes holds there too
  // (a guest's turn there keeps to the AI's own files of this chat: guest limits stay)
  if (exec.shared && !always && isGuestUser(exec.rt.db, exec.spec.userId)) return 'shared'
  if (exec.fromSlack) return 'slack'
  // has read rooms: a room read, a ✦ side chat, or another person's message quoted on this branch (chat/read-rooms.ts):
  // the card every time (deleteFilesTool), so only a scheduled run, which shows no card, is refused here
  // (words only: a mark that came from a file shared with the person alone says so, chat/grant-reads.ts)
  // (the person's own Always for deletes is final after a room read too: Rule A)
  if (exec.spec.clientKind === 'schedule' && !always && readRooms(exec)) return grantOnly(exec) ? 'sharedFile' : 'roomsSeen'
  return null
}

/** The cards of one answer: whether one was declined, whether one is open now. */
interface CardState { declined: boolean; open: boolean }
const cardStates = new WeakMap<object, CardState>()

const schema = (s: z.ZodType) => { const j = z.toJSONSchema(s, { target: 'draft-7' }) as Record<string, unknown>; delete j.$schema; return j }
const result = (text: string, summary: string, isError = true) => ({ content: [{ type: 'text' as const, text }], ...(isError ? { isError: true } : {}), summary: `${DELETE_FILES_TOOL} -> ${summary}` })

/** The day an item can be restored until, as the AI is told it: the team's day ("YYYY-MM-DD" in its time zone), the one
 * the card and the trash list show, not the UTC day (near midnight in a zone east of UTC that was a day earlier, QA
 * TC-015). */
export function restoreUntilDay(purgeAt: string, timeZone: string): string {
  return zonedDay(new Date(purgeAt), timeZone)
}

/** Is `rel` in the guest's own folder (nobody else can write it, so nobody can bring it back from the trash)? */
const inGuestOwn = (rel: string, guestId: string) => rel === `users/${guestId}` || rel.startsWith(`users/${guestId}/`)

/** A guest's card lines: the project line for items outside their own folder, the own-folder line for items in it. */
function guestUntil(plan: AiTrashPlan, guestId: string): ('untilGuestProject' | 'untilGuestOwn')[] {
  const own = (rel: string) => inGuestOwn(rel, guestId)
  return [
    ...(plan.items.some((i) => !own(i.rel)) ? ['untilGuestProject' as const] : []),
    ...(plan.items.some((i) => own(i.rel)) ? ['untilGuestOwn' as const] : []),
  ]
}

/** The card: what goes (every path in full, what each folder holds), whose files they are, who loses them, until when. */
export function deleteCard(plan: AiTrashPlan, L: Locale, timeZone: string, now = Date.now(), place: (path: string) => string = (p) => p, guestId: string | null = null): { question: string; details: { label: string; text: string; collapsedAt?: number; noSize?: boolean }[] } {
  const count = plan.items.length
  const files = plan.items.reduce((n, i) => n + (i.kind === 'folder' ? i.files : 1), 0)
  const date = new Intl.DateTimeFormat(L, { dateStyle: 'long', timeZone }).format(new Date(now + plan.retentionDays * DAY))
  const folders = plan.items.some((i) => i.kind === 'folder')
  const question = [
    fill(DELETE_TEXT.ask[L], { n: count }, L),
    folders ? fill(DELETE_TEXT.inside[L], { files }, L) : '',
    plan.others.length ? fill(DELETE_TEXT.others[L], { names: plan.others.map((o) => o.name).join(', ') }, L) : '',
    plan.lost ? fill(DELETE_TEXT.lost[L], { n: plan.lost, count }, L) : '',
    // how many cannot restore it says how many can write it: only for the owner and admins. Anyone else reads the rule,
    // the same whether one, none or all of them can write it (shown whenever someone else loses it, which they know)
    plan.writersShown ? (plan.noRestore ? fill(DELETE_TEXT.noRestore[L], { n: plan.noRestore, count }, L) : '') : plan.lost ? fill(DELETE_TEXT.noRestoreRule[L], { count }, L) : '',
    // a guest: where their deleted files go, in words they can act on (no Files › Trash, no admin)
    ...(guestId ? guestUntil(plan, guestId).map((k) => fill(DELETE_TEXT[k][L], { date }, L)) : [fill(DELETE_TEXT.until[L], { date }, L)]),
    fill(DELETE_TEXT.confirm[L], { count }, L),
  ].filter(Boolean).join(' ')
  // each item in full, in words (내 폴더 › 메모.txt; a folder with what it holds): place, chat/place-words.ts
  const line = (i: AiTrashPlan['items'][number]) => i.kind === 'file' ? place(i.rel)
    : `${place(i.rel)} (${[fill(DELETE_TEXT.files[L], { n: i.files }, L), i.folders ? fill(DELETE_TEXT.folders[L], { n: i.folders }, L) : ''].filter(Boolean).join(', ')})`
  const list = plan.items.map(line).join('\n')
  return {
    question,
    details: [
      // never folded: the AI picks the order, so nothing it lists may sit behind "전체 보기"
      { label: DELETE_TEXT.items[L], text: list, noSize: true },
      ...(plan.others.length ? [{ label: DELETE_TEXT.othersLabel[L], text: plan.others.map((o) => o.name).join('\n'), noSize: true }] : []),
    ],
  }
}

export function deleteFilesTool(exec: DeleteExec): Tool {
  const { rt, spec } = exec
  /** the last own-files plan (ownPlan), kept a moment between the up-front check and the call */
  let lastOwn: { key: string; at: number; plan: AiTrashPlan | null } | null = null
  // a guest (credentials/guest-ai.ts): the card, the result and the refusals say what a guest can reach
  const guest = isGuestUser(rt.db, spec.userId)
  const state = (): CardState => { let s = cardStates.get(exec); if (!s) cardStates.set(exec, s = { declined: false, open: false }); return s }
  // one audit row per call, whatever ends it
  type Audit = (detail: Record<string, unknown>, target: string | null) => void
  const auditor = (): Audit => {
    let written = false
    return (detail, target) => {
      if (written) return
      written = true
      try { audit(rt.db, { actor: spec.userId, action: 'files.ai_trash', target, detail: { turnId: spec.turnId, chatId: spec.chatId, ...detail } }) }
      catch (e) { rt.log.warn('delete_files audit row failed', { err: e, turn: spec.turnId }) }
    }
  }
  const refusedBy = (auditCall: Audit, why: DeleteRefusal, paths: string[]) => {
    auditCall({ outcome: 'refused', reason: why, paths: paths.slice(0, 50), requestId: null, trashIds: [] }, paths[0] ?? null)
    // a guest has no Files screen: the person who invited them deletes it
    return result(guest ? DELETE_REFUSAL[why].replaceAll(SCREEN, GUEST_SCREEN) : DELETE_REFUSAL[why], `refused: ${why}`)
  }
  return {
    name: DELETE_FILES_TOOL,
    description: DELETE_FILES_DESCRIPTION,
    inputSchema: schema(DeleteFilesInput),
    // before any other check or card of the turn (chat/tools.ts call): nobody to ask, or not the person's own chat
    refuse(args) {
      const why = deleteFilesRefusal(exec)
      if (!why) return null
      const a = DeleteFilesInput.safeParse(args)
      // the AI's own files of this chat (chat/own-files.ts): checked again in call()
      if (a.success && OWN_OVERRIDES.has(why) && ownPlan(a.data.paths)) return null
      const r = refusedBy(auditor(), why, a.success ? a.data.paths : [])
      return { text: r.content[0]!.text, summary: r.summary }
    },
    async call(args, files) {
      const auditCall = auditor()
      try { return await run(args, files, auditCall) } catch (e) {
        rt.log.warn('delete_files failed', { err: e, turn: spec.turnId })
        auditCall({ outcome: 'failed', reason: 'error', requestId: null, trashIds: [] }, null)
        return result(`${NONE}: internal error.`, 'failed')
      }
    },
  }

  /** The AI's own files go to the trash at once (the moves check the plan again: TeamFiles.trashAiPlan). */
  function trashOwn(plan: AiTrashPlan, auditCall: Audit) {
    lastOwn = null
    const svc = componentC(rt.ctx).files
    const user = exec.livePrincipal()
    // the history again right before the move: the plan was made a moment ago, a teammate may have saved since
    // an empty folder this chat made: planned again now (what is in it, on disk), never the plan of a moment ago
    if (!ownMade(rt.db, rt.files.fx.root, { userId: user.id, chatId: spec.chatId }, plan).own) {
      let fresh: AiTrashPlan | null = null
      try {
        const planned = svc.planAiTrash(user.id, plan.items.map((i) => i.rel), { noHistory: true })
        if (!('refused' in planned) && emptyOwn(user.id, planned.plan)) fresh = planned.plan
      } catch { fresh = null }
      if (!fresh) return result(`${NONE}: these files changed since; ask again with one call.`, 'changed')
      plan = fresh
    }
    const base = { paths: plan.items.map((i) => i.rel), entries: plan.entries, lost: plan.lost, noRestore: plan.noRestore, retentionDays: plan.retentionDays, others: plan.others.length, requestId: null, own: true }
    const target = plan.items[0]!.rel
    let done
    try { done = svc.trashAiPlan(user.id, plan, spec.turnId) } catch (e) {
      auditCall({ ...base, outcome: 'failed', trashIds: [] }, target)
      return result(`${NONE}: ${e instanceof ToolError ? e.message : internalWhy('delete_files', e, { turnId: spec.turnId, userId: user.id })}.`, 'failed')
    }
    const moved = done.trashed.length + done.stranded.length
    const outcome = moved === plan.items.length && !done.stranded.length ? 'trashed' : moved ? 'partial' : done.changed.length ? 'changed' : 'failed'
    auditCall({ ...base, outcome, trashIds: done.trashed.map((x) => x.trashId), changed: done.changed, failed: done.failed.map((f) => f.path), stranded: done.stranded }, target)
    if (!moved) return result(`${NONE}: ${done.changed.length ? `${done.changed.map(neutralizeTags).join(', ')} changed while it was checked. Ask again with one call` : done.failed.map((f) => `${neutralizeTags(f.path)}: ${neutralizeTags(f.error)}`).join('; ')}.`, done.changed.length ? 'changed' : 'failed')
    if (done.trashed.length && !guest) exec.patchToolStep?.(DELETE_FILES_TOOL, () => ({ trashed: { ids: done.trashed.map((x) => x.trashId).slice(0, 200) } }))
    const timeZone = teamTimeZone(rt.db)
    const until = done.trashed[0] && restoreUntilDay(done.trashed[0].purgeAt, timeZone)
    const text = [
      `These were files you made yourself in this chat (nobody else changed them), so no card was shown. Moved to the team trash (${done.trashed.length}, ${plan.entries} files and folders in all):\n${done.trashed.map((x) => `- ${neutralizeTags(x.path)}`).join('\n')}`,
      until ? `They can be restored until ${until} (in the team's time zone, ${timeZone}) on the Files screen › Trash (in the app: ${DELETE_TEXT.where[spec.locale]}), or put back with Undo on the step under your answer. Tell the user what went.` : '',
      done.stranded.length ? `Moved out of its place but not listed in the trash (the server log says where): ${done.stranded.map((x) => neutralizeTags(x.path)).join(', ')}. Tell the user an admin can recover it.` : '',
      done.changed.length ? `Not moved, changed while it was checked (left where it was): ${done.changed.map(neutralizeTags).join(', ')}.` : '',
      done.failed.length ? `Not moved:\n${done.failed.map((f) => `- ${neutralizeTags(f.path)}: ${neutralizeTags(f.error)}`).join('\n')}` : '',
    ].filter(Boolean).join('\n\n')
    return { content: [{ type: 'text' as const, text }], summary: `${DELETE_FILES_TOOL} -> ${done.trashed.length}/${plan.items.length} of the AI's own files to the trash (${plan.entries} entries, no card)` }
  }

  /** Every item of the plan is an empty folder this person's answers in this chat made (chat/own-files.ts). */
  function emptyOwn(userId: string, plan: AiTrashPlan): boolean {
    return !!plan.items.length && plan.items.every((i) => emptyFolderMadeHere(rt.db, rt.files.fx.root, { userId, chatId: spec.chatId }, i))
  }

  /** The plan of these paths when every item is the AI's own in this chat (chat/own-files.ts), else null. The history
   * is checked first (cheap), and only then is anything walked; the plan is kept a moment for the call right after the
   * up-front check (refuse, then call) and made again after that. */
  function ownPlan(paths: readonly string[]): AiTrashPlan | null {
    const key = JSON.stringify(paths)
    if (lastOwn && lastOwn.key === key && Date.now() - lastOwn.at < 5_000) return lastOwn.plan
    let plan: AiTrashPlan | null = null
    try {
      const user = exec.livePrincipal()
      const who = { userId: user.id, chatId: spec.chatId }
      if (paths.every((p) => ownHistory(rt.db, who, p.replace(/^\/+|\/+$/g, '')).own)) {
        const planned = componentC(rt.ctx).files.planAiTrash(user.id, paths, { maxEntries: OWN_TRASH_MAX_ENTRIES, noHistory: true })
        if (!('refused' in planned) && ownMade(rt.db, rt.files.fx.root, who, planned.plan).own) plan = planned.plan
      }
      // empty folders this chat made (QA TC-ask2-12): nothing in them, so nothing anyone sees goes; no card
      if (!plan) {
        const planned = componentC(rt.ctx).files.planAiTrash(user.id, paths, { noHistory: true })
        if (!('refused' in planned) && emptyOwn(user.id, planned.plan)) plan = planned.plan
      }
    } catch { plan = null }
    lastOwn = { key, at: Date.now(), plan }
    return plan
  }

  async function run(args: unknown, files: unknown, auditCall: Audit) {
    const refused = (why: DeleteRefusal, paths: string[]) => refusedBy(auditCall, why, paths)
    const a = DeleteFilesInput.safeParse(args)
    if (!a.success) {
      auditCall({ outcome: 'refused', reason: 'invalid_input', paths: [], requestId: null, trashIds: [] }, null)
      return result('Invalid input: ' + a.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), 'invalid input')
    }
    const paths = a.data.paths
    // the main AI only (subagents.ts PARENT_ONLY_TOOLS): a sub-agent's call comes with its own turn state
    if (files !== exec.files) return refused('subagent', paths)
    const mode = deleteFilesRefusal(exec)
    const s = state()
    // the AI's own files of this chat: no card, also where deletes are refused otherwise (a shared project chat, other
    // people's words, a scheduled run, Slack); never in a restricted, template or confidential chat, never after the
    // person said no to a delete in this answer
    if ((!mode || OWN_OVERRIDES.has(mode)) && !s.declined) {
      const own = ownPlan(paths)
      if (own) return trashOwn(own, auditCall)
    }
    if (mode) return refused(mode, paths)
    if (s.declined) return refused('declined', paths)
    // "Always allow" for deletes (chat/always-allow.ts; the owner, 2026-11-13): no card, also after a room read or a
    // shared file (the person's choice is final, docs/decisions/20261116-always-allow-final-rule-a.md); a card that does
    // show there leads with the room line
    const roomsRead = readRooms(exec)
    // another card open (a delete's too): this card waits its turn behind it (waitForPerson exclusive), as Claude Code
    // queues its prompts; nothing is refused (docs/decisions/20261201-card-never-alone.md)
    let user
    try { user = exec.livePrincipal() } catch {
      auditCall({ outcome: 'refused', reason: 'account_disabled', paths: paths.slice(0, 50), requestId: null, trashIds: [] }, paths[0] ?? null)
      return result('Access denied: this account is disabled.', 'denied: account disabled')
    }
    const svc = componentC(rt.ctx).files
    let planned
    try { planned = svc.planAiTrash(user.id, paths) } catch (e) {
      const text = e instanceof ToolError ? e.message : internalWhy('delete_files', e, { turnId: spec.turnId, userId: user.id })
      auditCall({ outcome: 'refused', reason: e instanceof ToolError && e.code === 'too_many' ? 'too_many' : 'error', paths: paths.slice(0, 50), requestId: null, trashIds: [] }, paths[0] ?? null)
      return result(`${NONE}: ${text}.`, e instanceof ToolError && e.code === 'too_many' ? 'refused: more than 200 entries' : 'failed')
    }
    if ('refused' in planned) {
      auditCall({ outcome: 'refused', reason: 'paths', paths: paths.slice(0, 50), refused: planned.refused.slice(0, 50), requestId: null, trashIds: [] }, paths[0] ?? null)
      const lines = planned.refused.map((r) => `- ${neutralizeTags(r.path)}: ${neutralizeTags(r.error)}`).join('\n')
      return result(`${NONE}, and nobody was asked: a delete runs only exactly as asked, and these paths cannot go to the trash from a chat:\n${lines}\nCall delete_files again without them if the user still wants the rest deleted.`, `refused: ${planned.refused.length} path(s)`)
    }
    const plan = planned.plan
    const L = spec.locale
    // the card only where undo cannot help or someone else's words may have asked (docs/decisions/
    // 20261201-undo-not-cards.md): a guest's own folder cannot be brought back by anyone; a chat that read rooms or
    // other people's messages. Everything else goes to the trash now, with Undo on the step
    const forGood = guest && plan.items.some((i) => inGuestOwn(i.rel, spec.userId))
    // (a room read in the person's own chat is their own reading: no card for it, decision 20261201-no-taint-cards)
    const othersHere = !!exec.otherAuthors || (roomsRead && !!exec.shared)
    if (!forGood && !othersHere) return trashed(user.id, plan, null, auditCall)
    const card = deleteCard(plan, L, teamTimeZone(rt.db), Date.now(), (p) => placeWords(rt.db, p, L, spec.userId), guest ? spec.userId : null)
    // after a room read the card says why it asks, first (the members and folder access cards' line)
    const question = roomsRead ? `${tr(seenWhy(exec, 'roomsSeenWhy'), L)}\n\n${card.question}` : card.question
    const requestId = uuidv7()
    // marked open while its card waits (a second delete's card queues behind it)
    s.open = true
    let answer: unknown
    const options = [{ label: DELETE_TEXT.yes[L], value: 'trash' }, { label: DELETE_TEXT.no[L], value: 'skip' }]
    const ask = (opts: typeof options, more: Record<string, unknown> = {}) => exec.waitForPerson({
      kind: 'ask_user', origin: 'server', requestId, question, multiple: false, allowText: false,
      options: opts, details: card.details, ...more,
      expiresAt: new Date(Date.now() + rt.askUserTimeoutMs()).toISOString(),
    } as TurnRequest, { timeoutMs: rt.askUserTimeoutMs(), exclusive: true })
    try {
      answer = await withAlways(exec.alwaysPlace?.(), 'delete_files', options, 'trash', ask)
    } finally { s.open = false }
    const picked = Array.isArray(answer) && answer.length === 1 ? answer[0] : answer
    if (picked !== 'trash') {
      // "no", or no answer (closed, timed out, the answer stopped): no more delete cards in this answer. Not a card kept
      // open after its wait (it still waits for the press; the AI goes on with the rest)
      if (exec.callNow?.deferred !== requestId) s.declined = true
      const base = { paths: plan.items.map((i) => i.rel), entries: plan.entries, lost: plan.lost, noRestore: plan.noRestore, retentionDays: plan.retentionDays, others: plan.others.length, requestId }
      // a card that waits after the answer ends (chat/open-questions.ts): this call deleted nothing, the next turn runs it
      auditCall({ ...base, outcome: picked === null || picked === undefined ? (exec.callNow?.deferred === requestId ? 'deferred' : 'no_answer') : 'declined', trashIds: [] }, plan.items[0]!.rel)
      return result(`The user did not allow this, so ${NONE.charAt(0).toLowerCase()}${NONE.slice(1)}. Do not delete or hide these another way (no move into another folder, no overwrite with empty content), and ask no other delete in this answer; ask the user what they want.`, 'not allowed by the user')
    }
    return trashed(user.id, plan, requestId, auditCall)
  }

  /** The moves of a plan (TeamFiles.trashAiPlan: everything again, then the moves, in one synchronous block), the step's
   * Undo, and what the AI is told. `requestId`: the card the person said yes to, or null (no card: undoable). */
  function trashed(userId: string, plan: AiTrashPlan, requestId: string | null, auditCall: Audit) {
    const svc = componentC(rt.ctx).files
    const L = spec.locale
    const base = { paths: plan.items.map((i) => i.rel), entries: plan.entries, lost: plan.lost, noRestore: plan.noRestore, retentionDays: plan.retentionDays, others: plan.others.length, requestId, ...(requestId ? {} : { card: false }) }
    const target = plan.items[0]!.rel
    let done
    try { done = svc.trashAiPlan(userId, plan, spec.turnId) } catch (e) {
      auditCall({ ...base, outcome: 'failed', trashIds: [] }, target)
      return result(`${NONE}: ${e instanceof ToolError ? e.message : internalWhy('delete_files', e, { turnId: spec.turnId, userId })}.`, 'failed')
    }
    const trashIds = done.trashed.map((x) => x.trashId)
    const moved = done.trashed.length + done.stranded.length
    // nothing moved: `changed` only when an item changed after the plan; when every item failed otherwise, `failed`
    const outcome = moved === plan.items.length && !done.stranded.length ? 'trashed' : moved ? 'partial' : done.changed.length ? 'changed' : 'failed'
    auditCall({ ...base, outcome, trashIds, changed: done.changed, failed: done.failed.map((f) => f.path), keptChanged: done.trashed.filter((x) => x.changed).map((x) => x.path), stranded: done.stranded }, target)
    if (!moved) {
      const when = requestId ? 'after the card was shown' : 'while it was checked'
      return result(`${NONE}: ${done.changed.length ? `${done.changed.map(neutralizeTags).join(', ')} changed ${when} (a file or folder was added, removed or changed, or who can see it or the trash setting changed). Ask again with one call${requestId ? '; the user confirms the current state on a new card' : ''}` : done.failed.map((f) => `${neutralizeTags(f.path)}: ${neutralizeTags(f.error)}`).join('; ')}.`, done.changed.length ? `changed ${requestId ? 'after the card' : 'while checked'}` : 'failed')
    }
    // the step's Undo: every item back from the trash (web Steps.tsx TrashUndo, through the Files screen's restore)
    if (trashIds.length && !guest) exec.patchToolStep?.(DELETE_FILES_TOOL, () => ({ trashed: { ids: trashIds.slice(0, 200) } }))
    const timeZone = teamTimeZone(rt.db)
    const until = done.trashed[0] && restoreUntilDay(done.trashed[0].purgeAt, timeZone)
    const undo = trashIds.length && !guest ? ' The step under your answer has an Undo button that puts them all back.' : ''
    const text = [
      requestId ? '' : 'No card was shown: a move to the trash can be undone, so it ran at once.',
      done.trashed.length ? `Moved to the team trash (${done.trashed.length}):\n${done.trashed.map((x) => `- ${neutralizeTags(x.path)}${x.changed ? ' (it changed while it moved and could not go back: everything in it went to the trash; tell the user to check it there)' : ''}`).join('\n')}` : '',
      until ? (guest
        ? `The user is a guest and has no trash screen. Project files stay in the team trash until ${until} (in the team's time zone, ${timeZone}), and the people who can change the project's files can bring them back until then (an admin can empty the trash sooner); files from the user's own folder cannot be brought back. Tell the user what went.`
        : `The user can restore each item until ${until} (in the team's time zone, ${timeZone}) on the Files screen › Trash (in their app: ${DELETE_TEXT.where[L]}); an admin can empty the trash before then.${undo} Tell the user in one or two short sentences what went and that they can undo it.`) : '',
      // a double fault (TeamFiles.remove): moved, but the trash list could not record it; the server log says where it is
      done.stranded.length ? `Moved out of its place but not listed in the trash (the server could not record it; it is kept in the server's trash storage, and the server log says where): ${done.stranded.map((x) => neutralizeTags(x.path)).join(', ')}. Tell the user it was removed from its folder and that an admin can recover it${guest ? '' : '; it is not in Files › Trash'}.` : '',
      done.changed.length ? `Not moved, changed ${requestId ? 'after the card was shown' : 'while it was checked'} (left where it was): ${done.changed.map(neutralizeTags).join(', ')}.` : '',
      done.failed.length ? `Not moved:\n${done.failed.map((f) => `- ${neutralizeTags(f.path)}: ${neutralizeTags(f.error)}`).join('\n')}` : '',
    ].filter(Boolean).join('\n\n')
    return { content: [{ type: 'text' as const, text }], summary: `${DELETE_FILES_TOOL} -> ${done.trashed.length}/${plan.items.length} to the trash${done.stranded.length ? `, ${done.stranded.length} out of place without a trash row` : ''} (${requestId ? 'confirmed by the user' : 'no card, undoable'}, ${plan.entries} entries)` }
  }
}
