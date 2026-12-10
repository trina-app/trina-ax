// An AI-made file over an existing team file this chat never read is a new version of it, not "name (2).ext" next to
// it (12-03, v0.35.0: an HTML quote's PDF exported again made a copy, then the AI asked to put the copy in the trash).
// docs/decisions/20261207-ai-remake-replaces-unread-file.md, tools/replace-unread.ts.
// Fixture: alice, erin = marketing (groups/marketing write); shared/ everyone write.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { makeHandler } from '../../server/src/mcp/protocol'
import type { TurnPerson } from '../../server/src/tools/url-gate'
import type { CardOutcome } from '../../server/src/policy/refusal'
import { REPLACE_TEXT } from '../../server/src/tools/replace-unread'
import { placeProduced } from '../../server/src/tools/make-file'
import { componentC } from '../../server/src/team-files/component'
import { which } from '../../server/src/config'
import { makeCApp, type CApp, type Person } from '../lib/c-app'

setDefaultTimeout(60_000)
let A: CApp
beforeAll(async () => { A = await makeCApp('ai-remake-replaces') })
afterAll(async () => { await A.close() })

/** a person whose card answers `answer`, recording every question */
function person(answer: CardOutcome, asked: string[], o: Partial<TurnPerson> = {}): TurnPerson {
  return { locale: 'en', confirm: async (q) => { asked.push(q); return answer === 'yes' }, confirmWhy: async (q) => { asked.push(q); return answer }, turnUrls: () => [], ...o }
}
let rpc = 0
async function make(who: Person, args: Record<string, unknown>, p?: TurnPerson) {
  const tc = A.toolCtx(who, A.turn(who, A.chat(who)))
  if (p) tc.person = p
  const r = await makeHandler(A.ctx.files, A.ctx.db, tc)({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name: 'make_file', arguments: args } }) as any
  return { text: r.result.content[0].text as string, isError: !!r.result.isError }
}
const versions = (rel: string) => A.ctx.db.query('SELECT kind FROM file_versions WHERE path = ? ORDER BY version').all(rel) as { kind: string }[]
const names = (dir: string) => fs.readdirSync(path.join(A.team, dir)).sort()
const bytes = (rel: string) => fs.readFileSync(path.join(A.team, rel))

describe('an AI remake of a file the chat never read', () => {
  test('own file (made in another chat): replaced in place, the old content a version, no copy, no card', async () => {
    const first = await make('alice', { content: 'a,b\n1,2\n', format: 'xlsx', output: 'users/alice/quotes/quote.xlsx' })
    expect(first.isError, first.text).toBe(false)
    const before = bytes('users/alice/quotes/quote.xlsx')
    const asked: string[] = []
    // a new chat: nothing read, the same file made again from new content
    const again = await make('alice', { content: 'a,b\n1,3\n', format: 'xlsx', output: 'users/alice/quotes/quote.xlsx' }, person('yes', asked))
    expect(again.isError, again.text).toBe(false)
    expect(again.text).not.toContain('(2)')
    expect(names('users/alice/quotes')).toEqual(['quote.xlsx'])
    expect(asked).toEqual([])
    expect(bytes('users/alice/quotes/quote.xlsx').equals(before)).toBe(false)
    expect(versions('users/alice/quotes/quote.xlsx')).toEqual([{ kind: 'edit' }])
    const ev = A.ctx.db.query("SELECT action FROM file_events WHERE path = 'users/alice/quotes/quote.xlsx' ORDER BY id DESC LIMIT 1").get() as { action: string }
    expect(ev.action).toBe('update')
  })

  test('every document format: docx, pptx, xlsx and pdf replace, never "(2)"', async () => {
    const pdf = !!which('typst')
    for (const [format, content] of [['docx', '# Quote\n\nv1\n'], ['pptx', '# Quote\n\nv1\n'], ['xlsx', 'a\n1\n'], ...(pdf ? [['pdf', '# Quote\n\nv1\n'] as const] : [])] as const) {
      const out = `users/alice/fmt/q.${format}`
      expect((await make('alice', { content, format, output: out })).isError).toBe(false)
      const r = await make('alice', { content: content.replace('1', '2'), format, output: out }, person('yes', []))
      expect(r.isError, `${format}: ${r.text}`).toBe(false)
    }
    expect(names('users/alice/fmt')).toEqual(['q.docx', ...(pdf ? ['q.pdf'] : []), 'q.pptx', 'q.xlsx'])
  })

  test("someone else's file: one ask before the write; yes replaces it with a version", async () => {
    expect((await make('erin', { content: '# Plan\nerin\n', format: 'docx', output: 'groups/marketing/plan.docx' })).isError).toBe(false)
    const asked: string[] = []
    const r = await make('alice', { content: '# Plan\nalice\n', format: 'docx', output: 'groups/marketing/plan.docx' }, person('yes', asked))
    expect(r.isError, r.text).toBe(false)
    expect(asked).toEqual([REPLACE_TEXT.ask.en.replace('{file}', 'plan.docx').replace('{who}', 'Erin Yoo')])
    expect(names('groups/marketing').filter((n) => n.startsWith('plan'))).toEqual(['plan.docx'])
    expect(versions('groups/marketing/plan.docx')).toEqual([{ kind: 'edit' }])
  })

  test("someone else's file: no on the card saves nothing and leaves the file as it was", async () => {
    expect((await make('erin', { content: '# Brief\nerin\n', format: 'docx', output: 'groups/marketing/brief.docx' })).isError).toBe(false)
    const before = bytes('groups/marketing/brief.docx')
    const asked: string[] = []
    const r = await make('alice', { content: '# Brief\nalice\n', format: 'docx', output: 'groups/marketing/brief.docx' }, person('declined', asked))
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Nothing was saved')
    expect(asked.length).toBe(1)
    expect(names('groups/marketing').filter((n) => n.startsWith('brief'))).toEqual(['brief.docx'])
    expect(bytes('groups/marketing/brief.docx').equals(before)).toBe(true)
    expect(versions('groups/marketing/brief.docx')).toEqual([])
  })

  test('the Korean card names the person and the file with the right particle', async () => {
    expect((await make('erin', { content: '# Memo\nerin\n', format: 'docx', output: 'groups/marketing/memo.docx' })).isError).toBe(false)
    const asked: string[] = []
    expect((await make('alice', { content: '# Memo\nalice\n', format: 'docx', output: 'groups/marketing/memo.docx' }, person('yes', asked, { locale: 'ko' }))).isError).toBe(false)
    expect(asked).toEqual(["'memo.docx'는 Erin Yoo님이 마지막으로 바꾼 파일이에요. AI가 이 파일을 새 버전으로 바꾸려고 해요. 지금 내용은 버전 기록에 남아요. 바꿀까요?"])
  })

  test('nobody to ask (a scheduled run): both kept, as before', async () => {
    expect((await make('erin', { content: '# Notes\nerin\n', format: 'docx', output: 'groups/marketing/notes.docx' })).isError).toBe(false)
    const asked: string[] = []
    const r = await make('alice', { content: '# Notes\nalice\n', format: 'docx', output: 'groups/marketing/notes.docx' }, person('yes', asked, { unattended: true }))
    expect(r.isError, r.text).toBe(false)
    expect(asked).toEqual([])
    expect(names('groups/marketing').filter((n) => n.startsWith('notes'))).toEqual(['notes (2).docx', 'notes.docx'])
  })

  test('own file in the person\'s own scheduled run: replaced, no card', async () => {
    expect((await make('alice', { content: '# Weekly\nv1\n', format: 'docx', output: 'users/alice/weekly.docx' })).isError).toBe(false)
    const asked: string[] = []
    expect((await make('alice', { content: '# Weekly\nv2\n', format: 'docx', output: 'users/alice/weekly.docx' }, person('yes', asked, { unattended: true }))).isError).toBe(false)
    expect(asked).toEqual([])
    expect(names('users/alice').filter((n) => n.startsWith('weekly'))).toEqual(['weekly.docx'])
    expect(versions('users/alice/weekly.docx')).toEqual([{ kind: 'edit' }])
  })

  test('a skill\'s file is never replaced unread: both kept, no card', async () => {
    fs.mkdirSync(path.join(A.team, 'users/alice/skills/s1'), { recursive: true })
    fs.writeFileSync(path.join(A.team, 'users/alice/skills/s1/ref.docx'), 'not a real docx, someone else\'s')
    const src = path.join(A.data, 'skill-new.docx')
    fs.writeFileSync(src, 'new')
    const asked: string[] = []
    const tc = A.toolCtx('alice', null)
    tc.person = person('yes', asked)
    const { replaceUnreadConsent } = await import('../../server/src/tools/replace-unread')
    expect(await replaceUnreadConsent(A.ctx, componentC(A.ctx).files, tc, ['users', 'alice', 'skills', 's1', 'ref.docx'], () => undefined)).toBeNull()
    expect(asked).toEqual([])
  })

  test('the file changes while the card waits: never replaced, both kept', async () => {
    expect((await make('erin', { content: '# Race\nerin\n', format: 'docx', output: 'groups/marketing/race.docx' })).isError).toBe(false)
    const asked: string[] = []
    const r = await make('alice', { content: '# Race\nalice\n', format: 'docx', output: 'groups/marketing/race.docx' }, person('yes', asked, {
      confirmWhy: async (q) => { asked.push(q); fs.writeFileSync(path.join(A.team, 'groups/marketing/race.docx'), 'changed by erin meanwhile'); return 'yes' },
    }))
    expect(r.isError, r.text).toBe(false)
    expect(asked.length).toBe(1)
    expect(fs.readFileSync(path.join(A.team, 'groups/marketing/race.docx'), 'utf8')).toBe('changed by erin meanwhile')
    expect(names('groups/marketing').filter((n) => n.startsWith('race'))).toEqual(['race (2).docx', 'race.docx'])
  })

  test('a file from outside (fetched) or a save of a new thing still keeps both', async () => {
    expect((await make('alice', { content: '# Dl\n', format: 'docx', output: 'users/alice/dl/a.docx' })).isError).toBe(false)
    const src = path.join(A.data, 'fetched.docx')
    for (const [name, po] of [['fetched', { fetched: true }], ['new thing', { thisAnswerOnly: true }]] as const) {
      fs.copyFileSync(path.join(A.team, 'users/alice/dl/a.docx'), src)
      const tc = A.toolCtx('alice', A.turn('alice', A.chat('alice')))
      tc.person = person('yes', [])
      const made = await placeProduced(A.ctx, componentC(A.ctx).files, tc, ['users', 'alice', 'dl', 'a.docx'], src, 'save_url', undefined, po)
      expect(made.conflictCopyOf, name).toBe('users/alice/dl/a.docx')
    }
  })
})
