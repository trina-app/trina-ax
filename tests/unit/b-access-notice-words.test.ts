// The access_changed notice in words (QA audit 12-02 B4; docs/decisions/20261202-files-sharing-p1.md): with the paths
// (`message`, for older apps) it carries `access`: each folder by its name, a team project's folder by the project's
// name, and gained / lost / changed; `self` for the person who made the change (the app shows them no toast).
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, harness, withOwner, type Harness } from './a-lib'

setDefaultTimeout(60_000)
let h: Harness
afterEach(async () => { await h?.close() })

type Notice = { code: string; message: string; access?: { self?: true; places: { name: string; project?: true; change: string }[] } }
const accessNotices = (userId: string) => h.hub.events
  .filter((e) => e.kind === 'publish' && e.target === userId && (e.data as { type: string }).type === 'notice' && ((e.data as { data: Notice }).data.code === 'access_changed'))
  .map((e) => (e.data as { data: Notice }).data)

test('a new project: its maker is told nothing to show (self), the people added read the project\'s name, not a path', async () => {
  h = await harness('b-access-notice-words')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  h.hub.events.length = 0
  const p = await mia.client.call('POST', '/api/projects', { name: 'Quote prep', scope: 'team', participants: [{ subjectType: 'user', subjectId: nora.id }] })
  expect(p.folderPath).toBe('projects/Quote prep')
  const mine = accessNotices(mia.id)
  expect(mine.length).toBeGreaterThan(0)
  for (const n of mine) expect(n.access?.self).toBe(true)
  const hers = accessNotices(nora.id)
  expect(hers).toHaveLength(1)
  expect(hers[0]!.message).toBe('projects/Quote prep')
  expect(hers[0]!.access).toEqual({ places: [{ name: 'Quote prep', project: true, change: 'gained' }] })

  // taken out again by mia: nora reads that she can't open it any more
  h.hub.events.length = 0
  const access = await mia.client.call('GET', `/api/projects/${p.id}/access`)
  await mia.client.call('PUT', `/api/projects/${p.id}/participants`, { participants: [], expectedHash: access.rulesHash })
  const lost = accessNotices(nora.id)
  expect(lost.at(-1)!.access?.places).toEqual([{ name: 'Quote prep', project: true, change: 'lost' }])
})
