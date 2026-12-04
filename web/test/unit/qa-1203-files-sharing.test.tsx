// The 12-03 real-use re-QA, files / sharing / rooms (docs/AGENTS/plan/20261203-0457-qa-files-sharing-1203.md): the
// rules behind the screens, one per finding. Activity folds by the page a notice opens, not its item (#37); a guest
// sees no empty Channels or Direct messages (#36); a skill's header takes its blank lines with it (#32); sign-ins that
// read the same are one device row (#46); the Files screen calls projects/ what its places do (#29).
import { describe, expect, test } from 'bun:test'
import type { InboxNotification, Room, Session } from '@mycel/shared/api'
import { foldSame } from '../../src/lib/activityKinds'
import { noticeFoldKey } from '../../src/components/settings/Notifications'
import { withKinds, type Section } from '../../src/components/panels/RoomsByKind'
import { splitHeader } from '../../src/components/skills/SkillEditDialog'
import { deviceKind, deviceLabel, groupDevices } from '../../src/lib/userAgent'
import { folderWords } from '../../src/lib/folderLabels'
import { translate } from '../../src/i18n'

const t = ((key: string, vars?: Record<string, unknown>) => translate('en', key as never, vars as never)) as never
const base = (over: Partial<InboxNotification>): InboxNotification => ({ id: 'n1', eventType: 'team.joined', sourceId: 's', code: 'team.joined', createdAt: '2026-12-02T01:00:00.000Z', readAt: null, chatId: null, link: null, outcome: null, ...over }) as InboxNotification

describe('#37 Activity: the same words that open the same page fold', () => {
  const reviewed = (id: string, outcome: 'approved' | 'declined' = 'approved') =>
    base({ id, sourceId: `sug-${id}`, code: 'skill.reviewed', eventType: 'skill.reviewed', link: 'skills', skillEdit: true, skillReview: { name: 'leave-request', outcome } })
  test('three approved edits of one skill, each at its own suggestion, are one row; a declined one is its own', () => {
    const rows = foldSame([reviewed('a'), reviewed('b'), reviewed('c'), reviewed('d', 'declined')], (x) => noticeFoldKey(x, t, 'en'))
    expect(rows.map((r) => [r.item.id, r.more.map((m) => m.id)])).toEqual([['a', ['b', 'c']], ['d', []]])
  })
  test('the same words in two chats stay two rows (the place is the page: /c/<chat>)', () => {
    const answer = (id: string, chatId: string) => base({ id, code: 'chat.answer_done', eventType: 'chat.answer_done', link: 'chat', chatId })
    expect(noticeFoldKey(answer('a', 'c1'), t, 'en')).not.toBe(noticeFoldKey(answer('b', 'c2'), t, 'en'))
  })
})

describe('#36 a guest sees only the kind sections that hold a conversation', () => {
  const room = (id: string, kind: Room['kind']) => ({ id, kind }) as Room
  const sections: Section[] = [{ key: 'project', rooms: [room('p', 'group')] }]
  test('a member keeps Channels and Direct messages, empty or not (their "+")', () => {
    expect(withKinds(sections).map((s) => [s.key, s.rooms.length])).toEqual([['team', 0], ['dm', 0]])
  })
  test('a guest: no empty Channels or Direct messages, their one place stays', () => {
    expect(withKinds(sections, { guest: true }).map((s) => [s.key, s.rooms.length])).toEqual([['project', 1]])
    const dm: Section[] = [{ key: 'dm', rooms: [room('g', 'group')] }]
    expect(withKinds(dm, { guest: true }).map((s) => s.key)).toEqual(['dm'])
  })
})

describe('#32 a skill file in the edit box starts at its first line of instructions', () => {
  test('the blank lines after the header go with it, and the file is saved back as it was', () => {
    const text = '---\nname: leave-request\ndescription: x\n---\n\n\n  \nFirst step\n\nSecond'
    const { head, body } = splitHeader(text)
    expect(body).toBe('First step\n\nSecond')
    expect(head + body).toBe(text)
    // no header: the text as it is, its blank lines too
    expect(splitHeader('\n\nPlain')).toEqual({ head: '', body: '\n\nPlain' })
  })
})

describe('#46 sign-ins that read the same are one device row', () => {
  const s = (id: string, ua: string | null, lastSeenAt: string, client: Session['client'] = 'web'): Session => ({ id, client, userAgent: ua, createdAt: lastSeenAt, lastSeenAt, expiresAt: '2027-01-01T00:00:00.000Z', current: false })
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
  test('ten "Web browser" sign-ins are one row with a count; another name is its own row; newest first', () => {
    const list = [...Array.from({ length: 10 }, (_, i) => s(`w${i}`, null, `2026-12-0${(i % 3) + 1}T0${i}:00:00.000Z`)), s('mac', MAC, '2026-12-03T09:00:00.000Z')]
    const name = (x: Session) => deviceLabel(x.client, x.userAgent, t)
    const g = groupDevices(list, name, (x) => deviceKind(x.client, x.userAgent))
    expect(g.map((x) => [x.name, x.sessions.length])).toEqual([['Chrome on macOS', 1], ['Web browser', 10]])
    expect(g[1]!.lastSeenAt).toBe('2026-12-03T08:00:00.000Z')
    expect(translate('en', 'settings.deviceSignIns', { n: 10 })).toBe('10 sign-ins')
  })
})

describe('#29 one name per place: projects/ is "Project folders" on the Files screen', () => {
  test('the row, a breadcrumb and a whole path say the places\' word, in every language', () => {
    for (const l of ['en', 'ko', 'ja', 'es', 'id', 'zh'] as const) {
      const w = folderWords(l, 'olga')
      expect(w.name('projects', 'projects')).toBe(translate(l, 'filesPanel.projects'))
      expect(w.path('projects/launch')).toBe(`${translate(l, 'filesPanel.projects')}/launch`)
    }
  })
})
