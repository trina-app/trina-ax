// Artifacts PR 7 (docs/design/artifacts.md §10.4; decision docs/decisions/20261209-artifacts-share.md): the file's Share
// dialog for an artifact gets Can view / Can edit per row and for new picks (a plain file never does), the line on what
// editors can do, Copy link to /a/<id>; a confidential artifact says it can't be shared and offers no search.
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { FileShares, Me } from '@mycel/shared/api'
import { FileShareDialog } from '../../src/components/FileShareDialog'
import { DialogHost } from '../../src/components/ui'
import { translate, useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { FakeEvent, installDom, mount, removeDom } from './dom-host'

setDefaultTimeout(30_000)
const en = (k: Parameters<typeof translate>[1], p: Record<string, string | number> = {}) => translate('en', k, p)
const PATH = 'users/junho/Artifacts/주간 보고.tslides'
const ART = 'A'.repeat(22)
const me = {
  user: { id: 'junho', username: 'junho', name: 'Junho', email: null, role: 'member', locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en', chatTrashRetentionDays: 14 },
  session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'self' },
} as unknown as Me
const base = (o: Partial<FileShares> = {}): FileShares => ({
  path: PATH, link: { id: 'L'.repeat(22), url: '/f/' + 'L'.repeat(22) }, canShare: true, owner: { id: 'junho', name: 'Junho' }, mine: true, teamFile: false,
  people: [{ subjectType: 'user', subjectId: 'jiwoo', name: 'Jiwoo' }], artifact: { id: ART }, ...o,
})

let answer: FileShares = base()
const calls: { method: string; url: string; body: any }[] = []
const copied: string[] = []
const realFetch = globalThis.fetch
const status = useSession.getState().status
beforeAll(() => {
  installDom()
  // navigator.clipboard is a read-only getter in CI's DOM: define it, never assign it.
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => { copied.push(s) } } })
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    const json = (v: unknown, s = 200) => new Response(JSON.stringify(v), { status: s, headers: { 'content-type': 'application/json' } })
    if (url.startsWith('/api/files/shares') && method === 'PUT') {
      const lv = body.levels?.[0]
      if (lv) answer = { ...answer, people: answer.people.map((p) => (p.subjectId === lv.subjectId ? { ...p, ...(lv.edit ? { edit: true as const } : { edit: undefined }) } : p)) }
      for (const a of body.add ?? []) answer = { ...answer, people: [...answer.people, { subjectType: a.subjectType, subjectId: a.subjectId, name: a.subjectId, ...(a.edit ? { edit: true as const } : {}) }] }
      return json(answer)
    }
    if (url.startsWith('/api/files/shares')) return json(answer)
    if (url.startsWith('/api/people')) return json({ people: [{ id: 'jiwoo', name: 'Jiwoo' }, { id: 'minji', name: 'Minji' }] })
    if (url.startsWith('/api/groups')) return json({ groups: [] })
    return json({})
  }) as unknown as typeof fetch
})
beforeEach(() => {
  calls.length = 0
  copied.length = 0
  answer = base()
  useLocaleStore.setState({ locale: 'en' })
  useUi.setState({ toasts: [] } as never)
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
})
afterEach(() => useSession.setState({ status }))
afterAll(() => { globalThis.fetch = realFetch; removeDom() })

async function dialog() {
  const m = await mount(<MemoryRouter><FileShareDialog path={PATH} onClose={() => {}} /><DialogHost /></MemoryRouter>)
  await m.until(() => m.find('file-share-people'), 'the dialog read')
  return m
}
async function choose(select: ReturnType<Awaited<ReturnType<typeof mount>>['get']>, value: string) {
  const { act } = await import('react')
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), 'value')!.set!.call(select, value)
    select.dispatchEvent(new FakeEvent('change', { bubbles: true }))
  })
}

test('an artifact: each row picks Can view or Can edit, saved as a level change', async () => {
  const m = await dialog()
  try {
    expect(m.get('file-share-artifact-note').textContent).toBe(en('fileShare.artifactNote'))
    expect(m.get('file-share-row-user-jiwoo').getAttribute('data-level')).toBe('view')
    const sel = m.get('file-share-level-user-jiwoo')
    await choose(sel, 'edit')
    const put = await m.until(() => calls.find((c) => c.method === 'PUT'), 'the level saved')
    expect(put.body).toEqual({ path: PATH, add: [], remove: [], levels: [{ subjectType: 'user', subjectId: 'jiwoo', edit: true }] })
    await m.until(() => m.get('file-share-row-user-jiwoo').getAttribute('data-level') === 'edit', 'the row shows edit')
  } finally {
    await m.unmount()
  }
})

test('new picks go with the level picked; Copy link copies the /a/<id> page', async () => {
  const m = await dialog()
  try {
    expect(m.find('file-share-pick-level')).toBeNull()
    await m.type('file-share-picker-search', 'minji')
    await m.click(await m.until(() => m.find('participant-add-user-minji'), 'Minji to add', 2000))
    await choose(m.get('file-share-pick-level'), 'edit')
    await m.click('file-share-save')
    const put = await m.until(() => calls.find((c) => c.method === 'PUT'), 'the share saved')
    expect(put.body.add).toEqual([{ subjectType: 'user', subjectId: 'minji', edit: true }])
    await m.click('file-share-copy-link')
    await m.until(() => copied.length > 0, 'copied')
    expect(copied[0]!.endsWith(`/a/${ART}`)).toBe(true)
  } finally {
    await m.unmount()
  }
})

test('a plain file: no levels; a confidential artifact: no search, says why', async () => {
  answer = base({ artifact: undefined })
  let m = await dialog()
  try {
    expect(m.find('file-share-level-user-jiwoo')).toBeNull()
    expect(m.find('file-share-artifact-note')).toBeNull()
    expect(m.get('file-share-row-user-jiwoo').textContent).toContain(en('fileShare.canView'))
  } finally { await m.unmount() }
  answer = base({ artifact: { id: ART, confidential: true }, people: [] })
  m = await dialog()
  try {
    expect(m.find('file-share-picker-search')).toBeNull()
    expect(m.get('file-share-confidential').textContent).toBe(en('fileShare.artifactConfidential'))
  } finally { await m.unmount() }
})

test('a viewer who may not share sees each grant\'s level as text', async () => {
  answer = base({ canShare: false, mine: false, owner: { id: 'seoyeon', name: 'Seoyeon' }, people: [{ subjectType: 'user', subjectId: 'junho', name: 'Junho', edit: true }] })
  const m = await dialog()
  try {
    expect(m.find('file-share-level-user-junho')).toBeNull()
    expect(m.get('file-share-row-user-junho').textContent).toContain(en('fileShare.canEdit'))
  } finally { await m.unmount() }
})
