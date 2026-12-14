// Free-form artifacts as Drive artifacts (artifacts PR 13; docs/design/artifacts.md §4.4; decision
// docs/decisions/20261209-artifacts-freeform.md): artifact_doc with template "page" makes a .tpage file with an
// artifact_docs row and versions; read / edit (exact edits and patch) / restore; who opens it (the owner, a project
// member, a non-member, a guest, a grant reader); /pages gives the source for the sandbox frame (never server HTML) with
// the brand's base; a grant reader never downloads the raw file; the HTML/PDF seam per type; "Drive에 저장" of an old
// chat page (once, then the same artifact; never from someone else's chat; never a guest).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { docRow, versionsOf } from '../../server/src/artifacts/store'
import { resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { HIDDEN_PATH, PAGE_TEMPLATE, brandVars, maskPageSource, pageExportFormats } from '../../server/src/artifacts/page'
import { kindOfPath } from '../../server/src/artifacts/model'
import { chatPageSavesUsed, resetChatPageSaves } from '../../server/src/artifacts/chat-page'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'

let A: CApp
let mine = '', minePath = '', chatA = '', atlas = ''
const get = (p: string, as: Person) => A.json(p, { as })
const share = (as: Person, p: string, body: Record<string, unknown>) => A.json('/api/files/shares', { as, ...jsonBody({ path: p, ...body }, 'PUT') })
const tool = (who: Person, args: Record<string, unknown>, chat?: string) => runArtifactDoc(A.ctx, args as never, A.toolCtx(who, A.turn(who, chat ?? A.chat(who))))
const HTML = '<h1 id="t">대출 계산기</h1><script>document.getElementById("t").textContent += "!"</script>'

beforeAll(async () => {
  A = await makeCApp('artifacts-freeform-api')
  A.ctx.db.query("INSERT INTO group_members VALUES ('finance', 'dana')").run()
  A.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES ('p-atlas', 'Atlas', 'projects/atlas', 'bob')").run()
  chatA = A.chat('alice')
  const r = await tool('alice', { action: 'create', template: 'page', title: '대출 계산기', content: { type: 'html', source: HTML }, request: '템플릿 없이 계산기 만들어 줘' }, chatA)
  expect(r.isError).toBeFalsy()
  mine = (r.structured as { id: string }).id
  minePath = docRow(A.ctx.db, mine)!.path
})
afterAll(async () => { await A.close() })

describe('the AI makes, reads, edits and restores a free-form artifact', () => {
  test('create: a .tpage file in My files › Artifacts, its row and v1; the row reads as kind page', async () => {
    expect(minePath).toBe('users/alice/Artifacts/대출 계산기.tpage')
    expect(kindOfPath(minePath)).toBe('page')
    const file = JSON.parse(fs.readFileSync(path.join(A.team, minePath), 'utf8'))
    expect(file).toEqual({ format: 1, kind: 'page', template: { id: 'page', version: 1 }, brandKit: null, title: '대출 계산기', content: { type: 'html', source: HTML } })
    // stored as kind 'document' (the kind CHECK is never rebuilt), read back as page
    expect((A.ctx.db.query('SELECT kind, template_id FROM artifact_docs WHERE id = ?').get(mine) as { kind: string; template_id: string })).toEqual({ kind: 'document', template_id: 'page' })
    expect(docRow(A.ctx.db, mine)!.kind).toBe('page')
    expect(versionsOf(A.ctx.db, mine).map((v) => v.version)).toEqual([1])
    const m = await get(`/api/artifact-docs/${mine}`, 'alice')
    expect(m.body).toMatchObject({ kind: 'page', template: { id: 'page', version: 1, name: 'Free-form' }, latest: 1, canEdit: true, sourceChatId: chatA })
    // the Files listing marks it as an artifact of kind page
    const list = await get('/api/files/tree?path=users/alice/Artifacts', 'alice')
    expect(list.body.entries.find((e: { name: string }) => e.name === '대출 계산기.tpage').artifact).toEqual({ id: mine, kind: 'page', version: 1 })
  })

  test('a bad page is refused with its problems and nothing is saved', async () => {
    const before = A.ctx.db.query('SELECT COUNT(*) n FROM artifact_docs').get() as { n: number }
    const r = await tool('alice', { action: 'create', template: 'page', title: 'x', content: { type: 'flash', source: 'x' } })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('type')
    const big = await tool('alice', { action: 'create', template: 'page', title: 'big', content: { type: 'html', source: 'x'.repeat(2 * 1024 * 1024 + 10) } })
    expect(big.isError).toBe(true)
    expect(big.text).toMatch(/bytes/)
    expect((A.ctx.db.query('SELECT COUNT(*) n FROM artifact_docs').get() as { n: number }).n).toBe(before.n)
  })

  test('read gives the source as it is (so edits can quote it); edits replace exactly; patch works too', async () => {
    const r = await tool('alice', { action: 'read', id: mine }, chatA)
    expect(r.text).toContain('type: html\n<h1 id="t">대출 계산기</h1>')
    const e = await tool('alice', { action: 'edit', id: mine, base: 1, edits: [{ old: '대출 계산기</h1>', new: '대출 이자 계산기</h1>' }], request: '제목 바꿔 줘' }, chatA)
    expect(e.isError).toBeFalsy()
    expect((e.structured as { version: number }).version).toBe(2)
    const p = await tool('alice', { action: 'edit', id: mine, base: 2, patch: [{ op: 'set', path: '/source', value: '<p>v3</p>' }] }, chatA)
    expect((p.structured as { version: number }).version).toBe(3)
    // an edit whose `old` is not there: nothing saved
    await expect(tool('alice', { action: 'edit', id: mine, base: 3, edits: [{ old: 'nope', new: 'x' }] }, chatA)).rejects.toThrow(/not found/)
    // stale base
    await expect(tool('alice', { action: 'edit', id: mine, base: 1, edits: [{ old: 'v3', new: 'v4' }] }, chatA)).rejects.toThrow(/stale/)
    expect(versionsOf(A.ctx.db, mine).length).toBe(3)
  })

  test('restore brings v2 back as v4 (tool and viewer); nothing is deleted', async () => {
    const r = await tool('alice', { action: 'restore', id: mine, version: 2 }, chatA)
    expect((r.structured as { version: number }).version).toBe(4)
    expect(JSON.parse(fs.readFileSync(path.join(A.team, minePath), 'utf8')).content.source).toContain('대출 이자 계산기')
    resetArtifactDocRestores()
    const v = await A.json(`/api/artifact-docs/${mine}/restore`, { as: 'alice', ...jsonBody({ version: 3 }) })
    expect(v.body).toEqual({ version: 5, restoredFrom: 3 })
    expect(versionsOf(A.ctx.db, mine).map((x) => x.restored_from)).toEqual([null, null, null, 2, 3])
  })

  test('templates lists "page" with the other templates', async () => {
    const r = await tool('alice', { action: 'templates' })
    expect(r.text).toContain('page@1 (page) Free-form / 템플릿 없이')
  })
})

describe('the viewer: /pages gives the source for the sandbox frame, never a page of the app', () => {
  test('free carries type and source; no server-drawn HTML pages; the brand base only when a kit is saved', async () => {
    const p = await get(`/api/artifact-docs/${mine}/pages`, 'alice')
    expect(p.status).toBe(200)
    expect(p.body.pages).toEqual([])
    expect(p.body.free).toEqual({ type: 'html', source: '<p>v3</p>', language: null, brand: {} })
    const v2 = await get(`/api/artifact-docs/${mine}/pages?version=2`, 'alice')
    expect(v2.body.free.source).toContain('대출 이자 계산기')
    // a saved kit: colours and the font as CSS custom properties
    A.ctx.db.query(`INSERT INTO brand_kits (id, name, logo, "primary", secondary, font, footer, footer_flags, theme, version, updated_by, updated_at) VALUES ('team', 'Acme', NULL, '#1f6feb', NULL, 'pretendard', '', '{}', 'auto', 1, 'carol', ?)`).run(new Date().toISOString())
    try {
      const b = (await get(`/api/artifact-docs/${mine}/pages`, 'alice')).body.free.brand as Record<string, string>
      expect(Object.keys(b)).toEqual(expect.arrayContaining(['--brand', '--font']))
      for (const [k, v] of Object.entries(b)) { expect(k).toMatch(/^--[a-z0-9-]+$/); expect(v).not.toMatch(/[;{}<>]/) }
    } finally { A.ctx.db.query("DELETE FROM brand_kits WHERE id = 'team'").run() }
  })

  test('brandVars lets no value through that could end a declaration', () => {
    const v = brandVars({ name: 'x', logo: null, primary: '#123456', secondary: null, font: 'pretendard', footer: '', pageNumbers: true, confidential: false, theme: 'auto' })
    expect(v['--brand']).toMatch(/^#[0-9a-f]{6}$/i)
    for (const val of Object.values(v)) expect(val).not.toMatch(/[;{}<>\\]/)
  })

  test('downloads per type: HTML always, PDF only where no script is needed', () => {
    expect(pageExportFormats('html')).toEqual(['html'])
    expect(pageExportFormats('react')).toEqual(['html'])
    expect(pageExportFormats('markdown')).toEqual(['html', 'pdf'])
    expect(pageExportFormats('svg')).toEqual(['html', 'pdf'])
    expect(pageExportFormats('mermaid')).toEqual(['html', 'pdf'])
    expect(pageExportFormats('code')).toEqual(['html'])
    // the template-artifact export list stays empty for a page until the export route (PR 9) is on the branch
    expect(PAGE_TEMPLATE.engine).toBeUndefined()
  })

  test('no thumbnail is ever drawn for a page (no script runs to make one)', async () => {
    const r = await A.req(`/api/files/thumb?path=${encodeURIComponent(minePath)}`, { as: 'alice', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(r.status).toBe(503)
    expect(JSON.parse(await r.text()).error.params.reason).toBe('no_preview')
  })
})

describe('who opens a free-form artifact', () => {
  test('a project member (the folder rules) opens a project page; a non-member and a guest get the 404', async () => {
    const chatB = A.chat('bob'); A.ctx.db.query("UPDATE chats SET project_id = 'p-atlas' WHERE id = ?").run(chatB)
    const r = await tool('bob', { action: 'create', template: 'page', title: 'Atlas board', content: { type: 'mermaid', source: 'graph TD; A-->B' } }, chatB)
    atlas = (r.structured as { id: string }).id
    expect(docRow(A.ctx.db, atlas)!.path).toBe('projects/atlas/Artifacts/Atlas board.tpage')
    // dana is in finance, which writes projects/atlas
    expect((await get(`/api/artifact-docs/${atlas}`, 'dana')).body).toMatchObject({ kind: 'page', via: 'rules', canEdit: true })
    expect((await get(`/api/artifact-docs/${atlas}/pages`, 'dana')).body.free.type).toBe('mermaid')
    // erin is not in the project; alice's page is hers alone
    const missing = await get('/api/artifact-docs/AAAAAAAAAAAAAAAAAAAAAA', 'erin')
    for (const [id, who] of [[atlas, 'erin'], [mine, 'bob'], [mine, 'erin']] as const) {
      const x = await get(`/api/artifact-docs/${id}/pages`, who)
      expect(x.status).toBe(404)
      expect(x.body.error.code).toBe(missing.body.error.code)
      expect(JSON.stringify(x.body)).not.toContain('v3')
    }
    // a guest never, even in the project
    A.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'dana'").run()
    try { expect((await get(`/api/artifact-docs/${atlas}`, 'dana')).status).toBe(404) } finally { A.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'dana'").run() }
  })

  test('a grant reader: the source only through the viewer; the raw file through the share stays refused', async () => {
    const s = await share('alice', minePath, { add: [{ subjectType: 'user', subjectId: 'erin' }] })
    expect(s.status).toBe(200)
    const m = await get(`/api/artifact-docs/${mine}`, 'erin')
    expect(m.body).toMatchObject({ kind: 'page', via: 'grant', path: null, canEdit: false })
    expect((await get(`/api/artifact-docs/${mine}/pages`, 'erin')).body.free.source).toBe('<p>v3</p>')
    const dl = await A.req(`/api/files/shared/${s.body.link.id}/download`, { as: 'erin' })
    expect(dl.status).toBe(409)
    expect(JSON.parse(await dl.text()).error.params).toEqual({ reason: 'artifact_use_viewer', artifact: mine })
    // a view grant never restores; the AI tool reads by the folder rules only
    resetArtifactDocRestores()
    expect((await A.json(`/api/artifact-docs/${mine}/restore`, { as: 'erin', ...jsonBody({ version: 1 }) })).status).toBe(403)
    await expect(tool('erin', { action: 'read', id: mine })).rejects.toThrow(/no artifact/)
    // raised to edit: restore works, written as alice, named erin
    expect((await share('alice', minePath, { levels: [{ subjectType: 'user', subjectId: 'erin', edit: true }] })).status).toBe(200)
    const r = await A.json(`/api/artifact-docs/${mine}/restore`, { as: 'erin', ...jsonBody({ version: 1 }) })
    expect(r.status).toBe(200)
    expect(versionsOf(A.ctx.db, mine).at(-1)).toMatchObject({ asked_by: 'erin', restored_from: 1 })
    // 사본 만들기 works for a page too: erin's own copy in her My files
    const c = await A.json(`/api/artifact-docs/${mine}/copy`, { as: 'erin', ...jsonBody({}) })
    expect(c.status).toBe(200)
    expect(docRow(A.ctx.db, c.body.id)!).toMatchObject({ kind: 'page', path: 'users/erin/Artifacts/대출 계산기.tpage' })
  })
})

describe('a grant reader never gets a team path they cannot open (review of #1327)', () => {
  test('the viewer\'s source, its Download and a copy: unreadable team paths masked; the owner still sees them', async () => {
    fs.mkdirSync(path.join(A.team, 'users/alice/HR'), { recursive: true })
    fs.writeFileSync(path.join(A.team, 'users/alice/HR/2027-salaries.png'), 'png')
    const src = [
      '<img src="users/alice/HR/2027-salaries.png">',
      "<a href='/users/alice/HR/plan 2027.xlsx'>plan</a>",
      '<div style="background:url(users/alice/HR/bg.png)"></div>',
      '![chart](users/alice/HR/chart%20q4.png) [notes](./users/alice/HR/notes.md)',
      'see users/alice/HR/memo.txt for the numbers',
      '<img src="shared/glossary.md"> <img src="https://example.com/x.png">',
      'const w = width/2; import x from "react-dom/client"',
    ].join('\n')
    const r = await tool('alice', { action: 'create', template: 'page', title: 'Masked', content: { type: 'html', source: src } })
    const id = (r.structured as { id: string }).id
    const p = docRow(A.ctx.db, id)!.path
    expect((await share('alice', p, { add: [{ subjectType: 'user', subjectId: 'erin' }] })).status).toBe(200)
    const seen = (await get(`/api/artifact-docs/${id}/pages`, 'erin')).body.free.source as string
    expect(seen).not.toContain('users/alice')
    expect(seen).not.toContain('salaries')
    expect(seen).not.toContain('plan 2027')
    expect(seen).toContain('.artifact-hidden/picture.png')
    // what the reader can open, web addresses and code stay as written
    expect(seen).toContain('<img src="shared/glossary.md">')
    expect(seen).toContain('https://example.com/x.png')
    expect(seen).toContain('const w = width/2; import x from "react-dom/client"')
    // the owner's view is untouched
    expect((await get(`/api/artifact-docs/${id}/pages`, 'alice')).body.free.source).toBe(src)
    // a copy by the reader carries the masked source
    const c = await A.json(`/api/artifact-docs/${id}/copy`, { as: 'erin', ...jsonBody({}) })
    expect(c.status).toBe(200)
    const copied = JSON.parse(fs.readFileSync(path.join(A.team, docRow(A.ctx.db, c.body.id)!.path), 'utf8')).content.source as string
    expect(copied).toBe(seen)
  })
})

describe('maskPageSource: by pattern, without breaking code (re-check of #1327)', () => {
  const tops = ['users', 'projects', 'shared']
  const keep = (p: string) => p.startsWith('shared/') || p.startsWith('users/erin/')
  test('a dashboard\'s code is untouched; a team path in a JS string is still masked', () => {
    const js = 'const avg = projects/count\nconst pct = users/total*100\nconst img = "users/alice/HR/x.png"'
    for (const type of ['react', 'html'] as const) {
      const src = type === 'html' ? `<script>${js}</script>` : js
      const out = maskPageSource(src, tops, keep, type)
      expect(out).toContain('const avg = projects/count')
      expect(out).toContain('const pct = users/total*100')
      expect(out).toContain(`const img = "${HIDDEN_PATH}"`)
      expect(out).not.toContain('users/alice')
    }
    // a bare users/<name> in prose names a person and stays; a react page's prose-like code is never touched
    expect(maskPageSource('<p>by users/alice</p>', tops, keep, 'html')).toBe('<p>by users/alice</p>')
    expect(maskPageSource('<p>users/alice/HR/memo.txt</p>', tops, keep, 'html')).toBe(`<p>${HIDDEN_PATH}</p>`)
  })
  test('a comment with no space, and a path hidden after # or ?, are masked', () => {
    expect(maskPageSource('<!--users/alice/HR/old.png-->', tops, keep, 'html')).toBe(`<!--${HIDDEN_PATH}-->`)
    expect(maskPageSource('<img src="users/erin/a.png#users/alice/HR/x.png">', tops, keep, 'html')).toBe(`<img src="${HIDDEN_PATH}">`)
    expect(maskPageSource('<img src="users/erin/a.png?p=users%2Falice%2FHR%2Fx.png">', tops, keep, 'html')).toBe(`<img src="${HIDDEN_PATH}">`)
    expect(maskPageSource('<img src="users/erin/a.png#top">', tops, keep, 'html')).toBe('<img src="users/erin/a.png#top">')
    expect(maskPageSource('see users/alice/HR/memo.txt.', tops, keep, 'markdown')).toBe(`see ${HIDDEN_PATH}.`)
  })
})

describe('Drive에 저장: an old chat page becomes a Drive artifact with v1', () => {
  const page = (chat: string, key: string, content: string, type = 'react', version = 1) => {
    const id = crypto.randomUUID()
    A.ctx.db.query('INSERT INTO artifacts (id, chat_id, message_id, key, version, type, title, language, content, created_at, asked_by) VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?)').run(id, chat, key, version, type, 'Old counter', content, new Date().toISOString(), 'alice')
    return id
  }
  const save = (id: string, as: Person) => A.json(`/api/artifacts/${id}/drive`, { as, ...jsonBody({}) })

  test('the version shown becomes v1 in My files › Artifacts; pressing again answers the same artifact', async () => {
    resetChatPageSaves()
    const chat = A.chat('alice')
    page(chat, 'counter', 'export default () => <b>v1</b>')
    const v2 = page(chat, 'counter', 'export default () => <b>v2</b>', 'react', 2)
    const r = await save(v2, 'alice')
    expect(r.status).toBe(200)
    expect(r.body.created).toBe(true)
    const d = docRow(A.ctx.db, r.body.id)!
    expect(d).toMatchObject({ kind: 'page', path: 'users/alice/Artifacts/Old counter.tpage', source_chat_id: chat, source_artifact: `${chat}/counter`, created_by: 'alice' })
    expect(versionsOf(A.ctx.db, d.id).map((v) => v.version)).toEqual([1])
    expect((await get(`/api/artifact-docs/${d.id}/pages`, 'alice')).body.free).toMatchObject({ type: 'react', source: 'export default () => <b>v2</b>' })
    // the chat's page is untouched
    expect((A.ctx.db.query('SELECT COUNT(*) n FROM artifacts WHERE chat_id = ?').get(chat) as { n: number }).n).toBe(2)
    const again = await save(v2, 'alice')
    expect(again.body).toEqual({ id: d.id, created: false, updated: false, version: 1 })
    expect((A.ctx.db.query('SELECT COUNT(*) n FROM audit_log WHERE action = ?').get('artifact.save') as { n: number }).n).toBe(1)
    // a newer chat version of the same page: the Drive artifact's next version, never the old snapshot (review of #1327)
    const v3 = page(chat, 'counter', 'export default () => <b>v3</b>', 'react', 3)
    const next = await save(v3, 'alice')
    expect(next.body).toEqual({ id: d.id, created: false, updated: true, version: 2 })
    expect((await get(`/api/artifact-docs/${d.id}/pages`, 'alice')).body.free.source).toBe('export default () => <b>v3</b>')
    expect(versionsOf(A.ctx.db, d.id).map((v) => v.asked_by)).toEqual(['alice', 'alice'])
  })

  test('the next version falls back to a new artifact (moved where they cannot write; changed outside the app), spending the budget once', async () => {
    resetChatPageSaves()
    const chat = A.chat('alice')
    page(chat, 'fb', '<p>1</p>', 'html')
    const first = await save(page(chat, 'fb', '<p>1b</p>', 'html', 2), 'alice')
    expect(first.body.created).toBe(true)
    // changed outside the app: a new artifact, not a version of the broken one
    const d1 = docRow(A.ctx.db, first.body.id)!
    fs.appendFileSync(path.join(A.team, d1.path), ' ')
    const used = chatPageSavesUsed('alice')
    const r2 = await save(page(chat, 'fb', '<p>3</p>', 'html', 3), 'alice')
    expect(r2.body).toMatchObject({ created: true, updated: false, version: 1 })
    expect(r2.body.id).not.toBe(first.body.id)
    expect(chatPageSavesUsed('alice')).toBe(used + 1)
    // moved where alice only reads (skills/: everyone reads, admins write): a new artifact again
    const d2 = docRow(A.ctx.db, r2.body.id)!
    const to = `skills/${path.basename(d2.path)}`
    fs.renameSync(path.join(A.team, d2.path), path.join(A.team, to))
    A.ctx.db.query('UPDATE artifact_docs SET path = ? WHERE id = ?').run(to, d2.id)
    const r3 = await save(page(chat, 'fb', '<p>4</p>', 'html', 4), 'alice')
    expect(r3.body).toMatchObject({ created: true, updated: false })
    expect(r3.body.id).not.toBe(d2.id)
    expect(chatPageSavesUsed('alice')).toBe(used + 2)
  })

  test('a double click makes one artifact', async () => {
    resetChatPageSaves()
    const chat = A.chat('alice')
    const id = page(chat, 'twice', '<p>twice</p>', 'html')
    const [a, b] = await Promise.all([save(id, 'alice'), save(id, 'alice')])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.body.id).toBe(b.body.id)
    expect([a.body.created, b.body.created].sort()).toEqual([false, true])
    expect((A.ctx.db.query('SELECT COUNT(*) n FROM artifact_docs WHERE source_artifact = ?').get(`${chat}/twice`) as { n: number }).n).toBe(1)
  })

  test('someone else\'s chat page: the 404 of a missing one; a guest 403; the deck 409; too large 409', async () => {
    const chat = A.chat('alice')
    const id = page(chat, 'mine', '<p>alice</p>', 'html')
    const missing = await save('00000000-0000-0000-0000-000000000000', 'bob')
    const r = await save(id, 'bob')
    expect(r.status).toBe(404)
    expect(r.body.error.code).toBe(missing.body.error.code)
    A.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'alice'").run()
    try { expect((await save(id, 'alice')).status).toBe(403) } finally { A.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'alice'").run() }
    const deckId = page(chat, 'intro-deck', '<p>deck</p>', 'html')
    expect((await save(deckId, 'alice')).body.error.params.reason).toBe('server_page')
    const big = page(chat, 'big', 'x'.repeat(2 * 1024 * 1024 + 100), 'html')
    expect((await save(big, 'alice')).body.error.params.reason).toBe('too_large')
  })

  test('a confidential chat\'s page stays confidential as a Drive artifact', async () => {
    resetChatPageSaves()
    const chat = A.chat('alice')
    A.ctx.db.query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(chat)
    const id = page(chat, 'secret', '<p>secret</p>', 'html')
    const r = await save(id, 'alice')
    expect(r.status).toBe(200)
    expect((await get(`/api/artifact-docs/${r.body.id}`, 'alice')).body.confidential).toBe(true)
  })
})
