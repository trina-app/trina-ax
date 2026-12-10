// File links whose path the AI typed wrong (server/src/chat/file-link-repair.ts). AI flow check 2026-11-17 on dev
// 30a54f4e2: the model writes the percent-encoding of a Korean path itself and slipped. FL-01 linked
// "단가표-2026.xlsx" with the path of "단기표-2026.xlsx"; FL-28 linked "2026-11-15-일요일-회의록.md" with the path
// "…-일요일-을요일-회의록.md". The labels were right; the links opened nothing.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API } from '@mycel/shared/api'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { FileLinkRepair, fileLinkResolver, linkPath, linkTeamPaths, pathStart, repairFileLinks, withLinkPath, type PathLabel } from '../../server/src/chat/file-link-repair'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const link = (rel: string, rest = '') => `/files/view?path=${encodeURIComponent(rel)}${rest}`

// the two links exactly as the answers had them
const FL01 = '[단가표-2026.xlsx](/files/view?path=groups%2F%EC%98%81%EC%97%85%2F%EB%8B%A8%EA%B8%B0%ED%91%9C-2026.xlsx&sheet=%EB%8B%A8%EA%B0%80%ED%91%9C)'
const FL28 = '[2026-11-15-일요일-회의록.md](/files/view?path=users%2Fsora%2F2026-11-15-%EC%9D%BC%EC%9A%94%EC%9D%BC-%EC%9D%84%EC%9A%94%EC%9D%BC-%ED%9A%8C%EC%9D%98%EB%A1%9D.md)'

let h: Harness
const socks: Record<string, TestSocket> = {}
beforeAll(async () => {
  h = await startHarness({ name: 'b-file-link-repair', askUserTimeoutMs: 4000, stallTimeoutMs: 60_000 })
  socks.alice = await h.ws('alice', { windowId: 'win-flr-alice' }); await socks.alice.next('hello')
})
afterAll(async () => { socks.alice?.close(); await h?.close() })
const put = (rel: string, s = 'x\n') => { const p = path.join(h.team, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s) }

describe('the link and its path', () => {
  test('the garbled paths decode to another name than the label', () => {
    expect(linkPath(FL01.slice(FL01.indexOf('(') + 1, -1))).toBe('groups/영업/단기표-2026.xlsx')
    expect(linkPath(FL28.slice(FL28.indexOf('(') + 1, -1))).toBe('users/sora/2026-11-15-일요일-을요일-회의록.md')
    // half a character: not UTF-8, no path to go by (the label still is)
    expect(linkPath('/files/view?path=shared%2F%EB%8B')).toBe('')
    expect(linkPath('/files/view?path=%E0%A4%A')).toBe('')
    expect(linkPath('https://example.com/files/view?path=a')).toBeNull()
    expect(linkPath('/files/other?path=a')).toBeNull()
    expect(linkPath('/api/files/download?path=shared%2Fa.pdf')).toBe('shared/a.pdf')
  })

  test('only the path is replaced: the sheet, page and # stay', () => {
    expect(withLinkPath('/files/view?path=x&sheet=%EB%8B%A8#top', '그룹/단가표 (최종).xlsx'))
      .toBe(`/files/view?path=${encodeURIComponent('그룹/단가표 (최종).xlsx')}&sheet=%EB%8B%A8#top`)
  })

  test('repairFileLinks re-points only what the resolver names; images, web links and good links stay', () => {
    const resolve = (p: string, label: string) => p.endsWith('단기표-2026.xlsx') && label === '단가표-2026.xlsx' ? 'groups/영업/단가표-2026.xlsx' : null
    const text = `가격은 ${FL01} 기준이에요. ![x](/files/view?path=a.png) [web](https://example.com/files/view?path=a) [ok](${link('shared/a.md')})`
    const out = repairFileLinks(text, resolve)
    expect(out).toContain(`[단가표-2026.xlsx](${link('groups/영업/단가표-2026.xlsx')}&sheet=%EB%8B%A8%EA%B0%80%ED%91%9C)`)
    expect(out).toContain('![x](/files/view?path=a.png)')
    expect(out).toContain('[web](https://example.com/files/view?path=a)')
    expect(out).toContain(`[ok](${link('shared/a.md')})`)
  })

  test('streaming: a link cut anywhere is held until it is complete, then repaired once', () => {
    const resolve = (p: string) => p === 'users/sora/2026-11-15-일요일-을요일-회의록.md' ? 'users/sora/2026-11-15-일요일-회의록.md' : null
    const whole = `저장했어요: ${FL28}. 끝.`
    for (let cut = 1; cut < whole.length; cut += 7) {
      const r = new FileLinkRepair(resolve)
      const out = r.push(whole.slice(0, cut)) + r.push(whole.slice(cut)) + r.flush()
      expect(out).toBe(`저장했어요: [2026-11-15-일요일-회의록.md](${link('users/sora/2026-11-15-일요일-회의록.md')}). 끝.`)
    }
    // plain text with a '[' that never becomes a link goes out at the end
    const r = new FileLinkRepair(resolve)
    expect(r.push('see [note')).toBe('see ')
    expect(r.held).toBe('[note')
    expect(r.push(' here] no link\n')).toBe('[note here] no link\n')
  })
})

describe('the resolver (the person\'s own access)', () => {
  test('the two cases: the label names the file in the folder the link names', () => {
    put('shared/영업/단가표-2026.xlsx')
    put('users/alice/2026-11-15-일요일-회의록.md')
    const resolve = fileLinkResolver(h.ctx.files, () => h.ctx.files.principal('alice'))
    expect(resolve('shared/영업/단기표-2026.xlsx', '단가표-2026.xlsx')).toBe('shared/영업/단가표-2026.xlsx')
    expect(resolve('users/alice/2026-11-15-일요일-을요일-회의록.md', '2026-11-15-일요일-회의록.md')).toBe('users/alice/2026-11-15-일요일-회의록.md')
    // a link that opens: left alone, whatever its label
    expect(resolve('shared/영업/단가표-2026.xlsx', 'price list')).toBeNull()
    // nothing of that name: left alone
    expect(resolve('shared/영업/없는-파일.xlsx', '없는-파일.xlsx')).toBeNull()
  })

  test('a name stored decomposed (NFD, a Mac upload) matches the label written composed', () => {
    const nfd = '회의록-NFD.md'.normalize('NFD')
    put(`shared/${nfd}`)
    const resolve = fileLinkResolver(h.ctx.files, () => h.ctx.files.principal('alice'))
    const fixed = resolve('shared/회의록-NFD-틀림.md', '회의록-NFD.md')
    expect(fixed?.normalize('NFC')).toBe('shared/회의록-NFD.md')
  })

  test('the folder part garbled too: this turn\'s own file of that name, only when there is exactly one', () => {
    put('shared/a/보고서.md'); put('shared/b/보고서.md'); put('shared/c/요약.md')
    const one = fileLinkResolver(h.ctx.files, () => h.ctx.files.principal('alice'), () => ['shared/c/요약.md'])
    expect(one('shared/\uFFFD/요약.md', '요약.md')).toBe('shared/c/요약.md')
    const two = fileLinkResolver(h.ctx.files, () => h.ctx.files.principal('alice'), () => ['shared/a/보고서.md', 'shared/b/보고서.md'])
    expect(two('shared/x/보고서.md', '보고서.md')).toBeNull()
  })

  test('never a path the person may not read', () => {
    put('users/dana/비밀.md')
    const resolve = fileLinkResolver(h.ctx.files, () => h.ctx.files.principal('alice'), () => ['users/dana/비밀.md'])
    expect(resolve('users/dana/비밀-틀림.md', '비밀.md')).toBeNull()
    expect(resolve('users/alice/비밀.md', '비밀.md')).toBeNull()
    // a folder the model wrote with '..' is never listed
    expect(resolve('shared/../users/dana/x.md', '비밀.md')).toBeNull()
    expect(resolve('../outside/x.md', 'x.md')).toBeNull()
  })
})

describe('in a chat turn', () => {
  test('the answer that reaches the person and the saved message have the right link', async () => {
    put('shared/영업/단가표-2026.xlsx')
    const c = (await h.api('alice').call(API.createChat, { body: {} })).id
    const garbled = '[단가표-2026.xlsx](/files/view?path=shared%2F%EC%98%81%EC%97%85%2F%EB%8B%A8%EA%B8%B0%ED%91%9C-2026.xlsx)'
    const r = await ask(h, socks.alice!, 'alice', c, fake({ say: `모니터 받침대는 ${garbled.slice(0, 40)}` }, { say: `${garbled.slice(40)} 기준 23,000원이에요.` }))
    expect(r.done.status).toBe('done')
    expect(r.done.content).toContain(`[단가표-2026.xlsx](${link('shared/영업/단가표-2026.xlsx')}) 기준 23,000원이에요.`)
    expect(r.done.content).not.toContain('%EB%8B%A8%EA%B8%B0')
    const saved = await h.api('alice').call(API.getChat, { params: { id: c } }).catch(() => null)
    if (saved && Array.isArray((saved as { messages?: unknown[] }).messages)) {
      expect(JSON.stringify(saved)).not.toContain('%EB%8B%A8%EA%B8%B0')
    }
  })
})

// demo rehearsal 12-02: an answer said "`groups/마케팅팀/브랜드/`" though the prompt asks for a link labelled with the
// name Files shows (SOURCE_LINK_RULE). Any team path written as text, by any engine, becomes that link.
describe('team paths written as text become links with the name Files shows', () => {
  const known: Record<string, string> = { 'groups/마케팅팀/브랜드': '브랜드', 'shared/영업/단가표.xlsx': '단가표.xlsx', 'users/alice': '내 폴더', 'shared/a b': 'a b' }
  const label: PathLabel = (rel) => known[rel] ?? null

  test('inline code and bare words; a slash at the end, a sentence mark or a particle after it', () => {
    expect(linkTeamPaths('`groups/마케팅팀/브랜드/`에 저장했어요.', label)).toBe(`[브랜드](${link('groups/마케팅팀/브랜드')})에 저장했어요.`)
    expect(linkTeamPaths('groups/마케팅팀/브랜드/에 저장했어요', label)).toBe(`[브랜드](${link('groups/마케팅팀/브랜드')})에 저장했어요`)
    expect(linkTeamPaths('저장 위치: groups/마케팅팀/브랜드/에서 보세요', label)).toBe(`저장 위치: [브랜드](${link('groups/마케팅팀/브랜드')})에서 보세요`)
    expect(linkTeamPaths('See `shared/영업/단가표.xlsx`.', label)).toBe(`See [단가표.xlsx](${link('shared/영업/단가표.xlsx')}).`)
    // a file's bare path is what a tool's own line says (an answer quoting it keeps it): only inline code and folders
    expect(linkTeamPaths('See shared/영업/단가표.xlsx.', label)).toBe('See shared/영업/단가표.xlsx.')
    // a folder without its slash reads like a tool's line too ("in shared/주간보고, or …"): as written
    expect(linkTeamPaths('saving in groups/마케팅팀/브랜드 is paused', label)).toBe('saving in groups/마케팅팀/브랜드 is paused')
    expect(linkTeamPaths('(`users/alice/`)', label)).toBe(`([내 폴더](${link('users/alice')}))`)
    // a folder name with a space, in code
    expect(linkTeamPaths('in `shared/a b/`', label)).toBe(`in [a b](${link('shared/a b')})`)
  })

  test('what the person may not open, a link already, a fenced code block and other text stay as written', () => {
    for (const t of ['`users/dana/비밀.md`', 'shared/없는/파일.md', `[단가표](${link('shared/영업/단가표.xlsx')})`, 'https://x.example/shared/영업/단가표.xlsx', 'a/shared/영업/단가표.xlsx',
      '`shared/../users/alice`', 'mygroups/마케팅팀/브랜드', '`npm run build`'])
      expect(linkTeamPaths(t, label)).toBe(t)
    const fenced = '경로는 이거예요:\n```\ngroups/마케팅팀/브랜드/\n```\n끝 `groups/마케팅팀/브랜드`'
    expect(linkTeamPaths(fenced, label)).toBe(`경로는 이거예요:\n\`\`\`\ngroups/마케팅팀/브랜드/\n\`\`\`\n끝 [브랜드](${link('groups/마케팅팀/브랜드')})`)
  })

  test('streaming: a path cut anywhere is held until its word ends, then linked once; a code block across pieces stays', () => {
    const whole = '배너는 `groups/마케팅팀/브랜드/`에 있고 단가는 `shared/영업/단가표.xlsx` 기준이에요.\n```\nshared/영업/단가표.xlsx\n```\n끝'
    const want = `배너는 [브랜드](${link('groups/마케팅팀/브랜드')})에 있고 단가는 [단가표.xlsx](${link('shared/영업/단가표.xlsx')}) 기준이에요.\n\`\`\`\nshared/영업/단가표.xlsx\n\`\`\`\n끝`
    for (let cut = 1; cut < whole.length; cut += 3) {
      const r = new FileLinkRepair(() => null, () => label)
      expect(r.push(whole.slice(0, cut)) + r.push(whole.slice(cut)) + r.flush()).toBe(want)
    }
    // without a label (a guest): nothing is held, nothing changes
    const g = new FileLinkRepair(() => null)
    expect(g.push('`groups/마케팅팀/브랜드/`')).toBe('`groups/마케팅팀/브랜드/`')
  })

  // review of #976
  test('Japanese and Chinese answers (no spaces) stream at once: only what could still be a path or a code span is held', () => {
    const r = new FileLinkRepair(() => null, () => label)
    expect(r.push('保存しました。ファイルを確認してください。')).toBe('保存しました。ファイルを確认してください。'.replace('认', '認'))
    expect(r.push('已保存到文件夹')).toBe('已保存到文件夹')
    // a start of a team path or an open code span waits for its end
    expect(r.push(' sha')).toBe(' ')
    expect(r.push('red/a b')).toBe('shared/a b')
    expect(r.push(' `gro')).toBe(' ')
    expect(r.push('ups/마케팅팀/브랜드/` 끝')).toBe(`[브랜드](${link('groups/마케팅팀/브랜드')}) 끝`)
  })

  test('code spans by their backtick runs; parentheses in a path stay inside the link', () => {
    expect(linkTeamPaths('``groups/마케팅팀/브랜드/``', label)).toBe(`[브랜드](${link('groups/마케팅팀/브랜드')})`)
    // a single backtick inside a double-backtick span is no span of its own
    expect(linkTeamPaths('`` a `groups/마케팅팀/브랜드/` b ``', label)).toBe('`` a `groups/마케팅팀/브랜드/` b ``')
    const paren: PathLabel = (rel) => (rel === 'shared/보고서 (최종).pdf' ? '보고서 (최종).pdf' : null)
    const out = linkTeamPaths('`shared/보고서 (최종).pdf`', paren)
    expect(out).toBe('[보고서 (최종).pdf](/files/view?path=shared%2F%EB%B3%B4%EA%B3%A0%EC%84%9C%20%28%EC%B5%9C%EC%A2%85%29.pdf)')
    expect(linkPath(out.slice(out.indexOf('](') + 2, -1))).toBe('shared/보고서 (최종).pdf')
  })

  test('indented code outside a list stays; an indented line in a list is the list\'s', () => {
    expect(linkTeamPaths('예:\n\n    `groups/마케팅팀/브랜드/`\n\n끝', label)).toBe('예:\n\n    `groups/마케팅팀/브랜드/`\n\n끝')
    expect(linkTeamPaths('- 배너\n    `groups/마케팅팀/브랜드/`', label)).toBe(`- 배너\n    [브랜드](${link('groups/마케팅팀/브랜드')})`)
    // a paragraph's indented next line is no code either
    expect(linkTeamPaths('저장했어요\n    `groups/마케팅팀/브랜드/`', label)).toBe(`저장했어요\n    [브랜드](${link('groups/마케팅팀/브랜드')})`)
  })

  test('the code block state follows every piece, also before paths are on, and is taken again from the kept text after a cut', () => {
    let on = false
    const r = new FileLinkRepair(() => null, () => (on ? label : null))
    expect(r.push('```\n')).toBe('```\n')
    on = true
    expect(r.push('`groups/마케팅팀/브랜드/`\n')).toBe('`groups/마케팅팀/브랜드/`\n')
    // a cut back into the block: still in it; a cut before it: not
    r.clear('앞\n```\n')
    expect(r.push('`groups/마케팅팀/브랜드/`\n')).toBe('`groups/마케팅팀/브랜드/`\n')
    r.clear('앞\n')
    expect(r.push('`groups/마케팅팀/브랜드/`\n')).toBe(`[브랜드](${link('groups/마케팅팀/브랜드')})\n`)
    const st = pathStart()
    linkTeamPaths('```\nx\n', null, st)
    expect(st.fence).toBe(true)
  })

  test('a bare path counts only after a space or an opening mark: never after a quote, a link or a piece cut mid-line', () => {
    const quoted = 'saved in "groups/마케팅팀/브랜드/", not in a subfolder.'
    for (let cut = 1; cut < quoted.length; cut++) {
      const r = new FileLinkRepair(() => null, () => label)
      expect(r.push(quoted.slice(0, cut)) + r.push(quoted.slice(cut)) + r.flush()).toBe(quoted)
    }
    expect(linkTeamPaths(`[x](${link('shared/a b')})groups/마케팅팀/브랜드/`, label)).toBe(`[x](${link('shared/a b')})groups/마케팅팀/브랜드/`)
    expect(linkTeamPaths('`a`groups/마케팅팀/브랜드/', label)).toBe('`a`groups/마케팅팀/브랜드/')
  })

  test('a path the person asked for stays visible next to its link', () => {
    const r = new FileLinkRepair(() => null, () => label, () => true)
    expect(r.push('경로는 `groups/마케팅팀/브랜드/`예요.\n')).toBe(`경로는 [브랜드](${link('groups/마케팅팀/브랜드')}) (\`groups/마케팅팀/브랜드/\`)예요.\n`)
  })

  test('in a chat turn: the folder the answer names opens in Drive, under its own name', async () => {
    put('shared/마케팅/브랜드/banner.png')
    const c = (await h.api('alice').call(API.createChat, { body: {} })).id
    const r = await ask(h, socks.alice!, 'alice', c, fake({ tool: 'list', args: { path: 'shared/마케팅/브랜드' } }, { tool: 'read', args: { path: 'shared/영업/단가표-2026.xlsx' } }, { say: '배너를 `shared/마케팅/' }, { say: '브랜드/`에 저장했어요. 원본은 `shared/영업/단가표-2026.xlsx` 기준이에요.' }))
    expect(r.done.status).toBe('done')
    expect(r.done.content).toContain(`배너를 [브랜드](${link('shared/마케팅/브랜드')})에 저장했어요.`)
    // a team path the person may not open stays as written (no existence leak): users/dana is not alice's
    put('users/dana/비밀/a.md')
    const r2 = await ask(h, socks.alice!, 'alice', c, fake({ tool: 'list', args: { path: 'users/dana/비밀' } }, { say: '`users/dana/비밀/` 는 열 수 없어요.' }))
    expect(r2.done.content).toContain('`users/dana/비밀/`')
    // a path no tool of this turn named (an earlier answer, the instructions echoed): as written, nothing held back
    const r3 = await ask(h, socks.alice!, 'alice', c, fake({ say: '예전엔 `shared/마케팅/브랜드/`였어요.' }))
    expect(r3.done.content).toBe('예전엔 `shared/마케팅/브랜드/`였어요.')
    // a tool named the place by the team folder's absolute path: the same place
    const r4 = await ask(h, socks.alice!, 'alice', c, fake({ tool: 'list', args: { path: `${h.team}/shared/마케팅/브랜드` } }, { say: '`shared/마케팅/브랜드/`에 있어요.' }))
    expect(r4.done.content).toContain(`[브랜드](${link('shared/마케팅/브랜드')})에 있어요.`)
    // the person asked for the path: it stays next to the link
    const r5 = await ask(h, socks.alice!, 'alice', c, `브랜드 폴더 경로 알려줘\n${fake({ tool: 'list', args: { path: 'shared/마케팅/브랜드' } }, { say: '`shared/마케팅/브랜드/`예요.' })}`)
    expect(r5.done.content).toContain(`[브랜드](${link('shared/마케팅/브랜드')}) (\`shared/마케팅/브랜드/\`)예요.`)
    expect(r.done.content).toContain(`[단가표-2026.xlsx](${link('shared/영업/단가표-2026.xlsx')}) 기준이에요.`)
  })
})
