// "Always allow" on every card (server/src/chat/always-allow.ts, docs/DECISIONS.md "Always allow on every card"; the
// owner, 2026-11-13: "항상 허용을 눌렀으면 안해야하는거 아니야?"). Covered: where it applies (the person's own app only: never
// a Slack question, a restricted turn or a confidential chat; a scheduled run only for a choice already made; the team's switch off: as before, the
// rows kept), the card (the "Always allow" answer before the no, buttons for three, the note), picking it (kept for
// that person and kind only, audited once; the next card of that kind is not raised, another kind's is), Settings
// (listed among the allowances, deleted by its own person only, another person's or a made-up id: 404).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, CARD_ALWAYS_KINDS, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { ALWAYS_VALUE, alwaysHere, alwaysOn, dropAlways, keepAlways, listAlways, withAlways, type AlwaysPlace } from '../../server/src/chat/always-allow'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { tr } from '../../server/src/chat/i18n'
import { deleteFilesRefusal } from '../../server/src/chat/delete-files'
import { postToRoomOff } from '../../server/src/chat/post-to-room'
import { skillFilesRefusal } from '../../server/src/chat/skill-files'

setDefaultTimeout(60_000)
let h: Harness
const socks: Record<string, TestSocket> = {}
beforeAll(async () => {
  h = await startHarness({ name: 'b-always-allow', askUserTimeoutMs: 4000, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'carol']) { socks[u] = await h.ws(u, { windowId: `win-aa-${u}` }); await socks[u]!.next('hello') }
})
afterAll(async () => { for (const s of Object.values(socks)) s.close(); await h.close() })

const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const abs = (rel: string) => path.join(h.team, rel)
type Ask = TurnRequest & { requestId: string; options?: { label: string; value: string }[] }
/** one answer in the person's own chat, from their app; each card answered with `answer` */
async function turn(user: string, content: string, answer: string) {
  const chatId = (await h.api(user).call(API.createChat, { body: {} })).id
  const r = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const cards: Ask[] = []
  const seen = new Set<string>()
  for (let waited = 0; ; waited += 50) {
    if (waited > 60_000) throw new Error('the answer did not end')
    for (const f of socks[user]!.frames) {
      if (f.type !== 'turn.request' || f.data.turnId !== r.turnId || seen.has(f.data.request.requestId)) continue
      seen.add(f.data.request.requestId)
      cards.push(f.data.request as Ask)
      await h.api(user).call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: f.data.request.requestId, answer } })
    }
    const done = socks[user]!.frames.find((f) => f.type === 'message.done' && f.data.messageId === r.assistantMessage.id)
    if (done && done.type === 'message.done') return { cards, content: done.data.message.content as string }
    await Bun.sleep(50)
  }
}
const values = (c: Ask) => c.options?.map((o) => o.value)

const place = (o: Partial<AlwaysPlace> = {}): AlwaysPlace => ({ db: h.ctx.db, userId: 'alice', chatId: 'chat-always', turnId: 'turn-1', locale: 'en', clientKind: 'web', ...o })
const YES_NO = [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }]
const clear = () => h.ctx.db.query('DELETE FROM card_always_allow').run()

describe('where it applies', () => {
  test('the person\'s own app: offered; a scheduled run, a Slack question, a restricted turn: never offered (a choice made holds in the first two)', () => {
    clear()
    for (const k of ['web', 'desktop', 'mobile']) expect(alwaysHere(place({ clientKind: k }), 'project_members'), k).toBe('offer')
    for (const k of ['slack', null]) expect(alwaysHere(place({ clientKind: k }), 'project_members'), String(k)).toBeNull()
    // a scheduled run: nobody to answer, so never offered (owner 2026-11-14: a choice already made holds there)
    expect(alwaysHere(place({ clientKind: 'schedule' }), 'project_members')).toBeNull()
    expect(alwaysHere(place({ restricted: true }), 'project_members')).toBeNull()
    expect(alwaysHere(null, 'project_members')).toBeNull()
    // on for alice: also in her own scheduled run (owner 2026-11-14), only hers: carol's run asks as before, and a
    // restricted or confidential turn still never; another kind is not covered
    keepAlways(h.ctx.db, 'alice', 'project_members', null)
    expect(alwaysHere(place(), 'project_members')).toBe('on')
    expect(alwaysHere(place({ clientKind: 'schedule' }), 'project_members')).toBe('on')
    // and in a question she asks from Slack (parity audit B15): her own choice holds there too, never offered
    expect(alwaysHere(place({ clientKind: 'slack' }), 'project_members')).toBe('on')
    expect(alwaysHere(place({ clientKind: 'slack', userId: 'carol' }), 'project_members')).toBeNull()
    expect(alwaysHere(place({ clientKind: null }), 'project_members')).toBeNull()
    expect(alwaysHere(place({ clientKind: 'schedule', userId: 'carol' }), 'project_members')).toBeNull()
    expect(alwaysHere(place({ clientKind: 'schedule' }), 'video')).toBeNull()
    expect(alwaysHere(place({ clientKind: 'schedule', restricted: true }), 'project_members')).toBeNull()
    // and in a ✦ side chat or after a room read, in her own app, a grant is only hers: carol is offered it
    expect(alwaysHere(place({ userId: 'carol' }), 'project_members')).toBe('offer')
  })

  test('the team\'s switch off: no "Always allow" and the rows are ignored, kept; on again, they count', () => {
    clear()
    keepAlways(h.ctx.db, 'alice', 'video', null)
    updateTeamSettings(h.ctx.db, { roomAlwaysAllow: false })
    try {
      expect(alwaysOn(h.ctx.db, 'alice', 'video')).toBe(false)
      expect(alwaysHere(place(), 'video')).toBeNull()
      expect(listAlways(h.ctx.db, 'alice')).toHaveLength(1)
    } finally { updateTeamSettings(h.ctx.db, { roomAlwaysAllow: true }) }
    expect(alwaysOn(h.ctx.db, 'alice', 'video')).toBe(true)
  })
})

describe('the card', () => {
  test('offered: "Always allow" before the no, as buttons, with the note; picking it keeps it once (audited) and answers yes', async () => {
    clear()
    const seen: { options: { label: string; value: string }[]; extra: { buttons?: true; note?: string } }[] = []
    const v = await withAlways(place(), 'delete_files', YES_NO, 'yes', async (options, extra) => { seen.push({ options, extra }); return ALWAYS_VALUE })
    expect(v).toBe('yes')
    expect(seen).toHaveLength(1)
    expect(seen[0]!.options).toEqual([{ label: 'Yes', value: 'yes' }, { label: 'Always allow', value: ALWAYS_VALUE }, { label: 'No', value: 'no' }])
    expect(seen[0]!.extra.buttons).toBe(true)
    // the note says what it covers for this kind (QA TC-ask2-15), not "this kind of change"
    expect(seen[0]!.extra.note).toContain('Trina no longer asks before it moves files to the trash')
    const audits = () => h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'ai.always_allow' AND actor_id = 'alice'").all() as { detail: string }[]
    expect(audits().filter((a) => JSON.parse(a.detail).kind === 'delete_files' && JSON.parse(a.detail).on === true)).toHaveLength(1)
    // the next card of this kind: not raised; another kind's still is; another person's still is
    let asked = 0
    expect(await withAlways(place(), 'delete_files', YES_NO, 'yes', async () => { asked++; return 'no' })).toBe('yes')
    expect(asked).toBe(0)
    expect(await withAlways(place(), 'project_members', YES_NO, 'yes', async () => { asked++; return 'no' })).toBe('no')
    expect(await withAlways(place({ userId: 'bob' }), 'delete_files', YES_NO, 'yes', async () => { asked++; return 'no' })).toBe('no')
    expect(asked).toBe(2)
    // keeping it again adds no second audit row
    keepAlways(h.ctx.db, 'alice', 'delete_files', null)
    expect(audits().filter((a) => JSON.parse(a.detail).kind === 'delete_files' && JSON.parse(a.detail).on === true)).toHaveLength(1)
  })

  test('the move and send cards say what Always allow covers for them, in every language (TC-cards-8)', async () => {
    clear()
    try {
      for (const [kind, key] of [['move_files', 'cardAlwaysNoteMoveFiles'], ['post_to_room', 'cardAlwaysNotePostToRoom']] as const) {
        let note: string | undefined
        await withAlways(place(), kind, YES_NO, 'yes', async (_o, extra) => { note = extra.note; return 'no' })
        expect(note).toBe(tr(key, 'en'))
        expect(note).not.toContain('web pages')
        for (const L of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) expect(tr(key, L)).not.toBe(tr('cardAlwaysNote', L))
      }
      expect(tr('cardAlwaysNoteMoveFiles', 'ko')).toContain('파일이나 메시지가 시켜도 마찬가지예요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.')
      expect(tr('cardAlwaysNotePostToRoom', 'en')).toContain('even when a file or message tells it to. Undo it in Settings › Allowed for Trina.')
    } finally { clear() }
  })

  test('the card\'s own answers stay as they were: yes, no and no answer pass through; four answers are not buttons', async () => {
    clear()
    expect(await withAlways(place(), 'project_members', YES_NO, 'yes', async () => 'yes')).toBe('yes')
    expect(await withAlways(place(), 'project_members', YES_NO, 'yes', async () => null)).toBeNull()
    expect(alwaysOn(h.ctx.db, 'alice', 'project_members')).toBe(false)
    const three = [{ label: 'Send', value: 'send' }, { label: 'Send with files', value: 'send_files' }, { label: 'No', value: 'no' }]
    let extra: { buttons?: true } = {}
    await withAlways(place(), 'post_to_room', three, 'send', async (_o, e) => { extra = e; return 'no' })
    expect(extra.buttons).toBeUndefined()
  })
})

describe('Settings › 트리나에게 허용한 것', () => {
  test('listed among the allowances; deleted by its own person only; a made-up kind or another person\'s: 404', async () => {
    clear()
    keepAlways(h.ctx.db, 'alice', 'project_members', null)
    keepAlways(h.ctx.db, 'alice', 'skill_save', null)
    const items = (await h.api('alice').call(API.listAiAllowances)).items
    expect(items.filter((i) => i.kind === 'card').map((i) => i.id).sort()).toEqual(['card:project_members', 'card:skill_save'])
    expect((await h.api('bob').call(API.listAiAllowances)).items.filter((i) => i.kind === 'card')).toEqual([])
    expect((await h.req('bob', '/api/ai-allowances/card:project_members', { method: 'DELETE', headers: { 'x-mycel-csrf': '1' } })).status).toBe(404)
    expect((await h.req('alice', '/api/ai-allowances/card:not_a_kind', { method: 'DELETE', headers: { 'x-mycel-csrf': '1' } })).status).toBe(404)
    await h.api('alice').call(API.deleteAiAllowance, { params: { id: 'card:project_members' } })
    expect(alwaysOn(h.ctx.db, 'alice', 'project_members')).toBe(false)
    expect(alwaysOn(h.ctx.db, 'alice', 'skill_save')).toBe(true)
    expect(dropAlways(h.ctx.db, 'alice', 'card:project_members')).toBe(false)
  })

  test('every kind has its plain words in every language of the app', async () => {
    const { DICTS } = await import('../../web/src/i18n')
    for (const [lang, dict] of Object.entries(DICTS)) for (const k of CARD_ALWAYS_KINDS) expect((dict as Record<string, string>)[`allowances.card.${k}`], `${lang} ${k}`).toBeTruthy()
  })
})

// review of #678: each kind's card in a real answer: offered on the first card, then no card (TC-579, TC-580)
describe('in a real answer, once picked: no card', () => {
  test('move_files: a copy into a folder more people see', async () => {
    try {
      for (const n of [1, 2]) { fs.mkdirSync(path.dirname(abs(`users/alice/aa-move-${n}.md`)), { recursive: true }); fs.writeFileSync(abs(`users/alice/aa-move-${n}.md`), 'note\n') }
      const first = await turn('alice', fake({ tool: 'copy_files', args: { paths: ['users/alice/aa-move-1.md'], to_folder: 'shared' } }, { say: 'done' }), '__always')
      expect(first.cards.map(values)).toEqual([['allow', '__always', 'deny']])
      expect(fs.existsSync(abs('shared/aa-move-1.md'))).toBe(true)
      const next = await turn('alice', fake({ tool: 'copy_files', args: { paths: ['users/alice/aa-move-2.md'], to_folder: 'shared' } }, { say: 'done' }), 'deny')
      expect(next.cards).toEqual([])
      expect(fs.existsSync(abs('shared/aa-move-2.md'))).toBe(true)
    } finally { clear() }
  })

  test('save_wider: what a 1:1 chat says, saved where the whole team sees it', async () => {
    try {
      // (a team file alice can open no longer asks: docs/decisions/20261201-no-taint-cards.md; other people's words do)
      const dm = (await h.api('alice').call(API.createRoom, { body: { kind: 'dm', userId: 'erin' } })).id
      await h.api('erin').call(API.sendRoomMessage, { params: { id: dm }, body: { body: 'our campaign brief', clientMessageId: 'cm-' + crypto.randomUUID(), mentions: [], fileIds: [] } })
      const read = { tool: 'room_read', args: { room: dm } }
      const first = await turn('alice', fake(read, { tool: 'write', args: { file_path: 'shared/aa-wider-1.md', content: 'from the brief\n' } }, { say: 'done' }), '__always')
      expect(first.cards.map(values)).toEqual([['save', '__always', 'skip']])
      expect(fs.existsSync(abs('shared/aa-wider-1.md'))).toBe(true)
      const next = await turn('alice', fake(read, { tool: 'write', args: { file_path: 'shared/aa-wider-2.md', content: 'again\n' } }, { say: 'done' }), 'skip')
      expect(next.cards).toEqual([])
      expect(fs.existsSync(abs('shared/aa-wider-2.md'))).toBe(true)
    } finally { clear() }
  })

  test('skill_save: a team skill saved by an admin', async () => {
    const skill = (n: number) => ({ tool: 'write', args: { file_path: `skills/aa-skill-${n}/SKILL.md`, content: `---\nname: aa-skill-${n}\ndescription: test skill ${n}\n---\nDo the thing.\n` } })
    try {
      const first = await turn('carol', fake(skill(1), { say: 'done' }), '__always')
      expect(first.cards.map(values)).toEqual([['save', '__always', 'skip']])
      expect(fs.existsSync(abs('skills/aa-skill-1/SKILL.md'))).toBe(true)
      const next = await turn('carol', fake(skill(2), { say: 'done' }), 'skip')
      expect(next.cards).toEqual([])
      expect(fs.existsSync(abs('skills/aa-skill-2/SKILL.md'))).toBe(true)
    } finally { clear() }
  })
})

// owner 2026-11-14 (QA TC-1296): in a scheduled run the task person's own Always allow lets the tools that refused the run
// ("nobody can answer the card") go on; another member's choice, the team's switch off, and a kind not chosen never do
describe('scheduled runs: delete_files, post_to_room, skill_files', () => {
  const exec = (userId: string, extra: Record<string, unknown> = {}) => {
    const chatId = `chat-sched-${userId}`
    const spec = { clientKind: 'schedule', userId, chatId, locale: 'en', assistantId: null }
    return { spec, shared: null, restricted: false, templateRun: false, roomsSeen: false, otherAuthors: false, fromSlack: false, rt: h.rt(), alwaysPlace: () => place({ userId, chatId, clientKind: 'schedule' }), ...extra } as never
  }
  const refusals = (userId: string) => ({
    del: deleteFilesRefusal(exec(userId)) as string | null,
    post: postToRoomOff(exec(userId))?.summary ?? null,
    skill: skillFilesRefusal(exec(userId), {})?.summary ?? null,
  })
  const off: { del: string | null; post: string | null; skill: string | null } = { del: 'scheduled', post: 'post_to_room -> refused: scheduled run', skill: 'skill_files -> refused: scheduled run' }

  test('with no choice: all three refuse the run; with the person\'s own kind: each goes on, only that one', () => {
    clear()
    expect(refusals('alice')).toEqual(off)
    keepAlways(h.ctx.db, 'alice', 'delete_files', null)
    expect(refusals('alice')).toEqual({ ...off, del: null })
    keepAlways(h.ctx.db, 'alice', 'post_to_room', null)
    keepAlways(h.ctx.db, 'alice', 'skill_files', null)
    expect(refusals('alice')).toEqual({ del: null, post: null, skill: null })
  })

  test('alice\'s choices do not apply in carol\'s run, and the team\'s switch off ends them in hers', () => {
    clear()
    for (const k of ['delete_files', 'post_to_room', 'skill_files'] as const) keepAlways(h.ctx.db, 'alice', k, null)
    expect(refusals('carol')).toEqual(off)
    updateTeamSettings(h.ctx.db, { roomAlwaysAllow: false })
    try { expect(refusals('alice')).toEqual(off) } finally { updateTeamSettings(h.ctx.db, { roomAlwaysAllow: true }) }
    expect(refusals('alice')).toEqual({ del: null, post: null, skill: null })
    clear()
  })

  test('the grant is read for the turn\'s own person only (a side chat and a room read use the same place): alice has it, carol is offered it', () => {
    clear()
    keepAlways(h.ctx.db, 'alice', 'room_change', null)
    expect(alwaysHere(place({ userId: 'alice' }), 'room_change')).toBe('on')
    expect(alwaysHere(place({ userId: 'carol' }), 'room_change')).toBe('offer')
    clear()
  })
})
