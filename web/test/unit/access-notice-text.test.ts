// The access_changed toast's words (src/lib/accessNotice.ts; QA audit 12-02 B4): places by name, one sentence per kind
// of change, nothing for the person who made the change, the old paths line from an older server.
import { expect, test } from 'bun:test'
import { translate, type MessageKey, type Params } from '../../src/i18n'
import { accessChangedText } from '../../src/lib/accessNotice'

const en = (k: MessageKey, p?: Params) => translate('en', k, p)
const ko = (k: MessageKey, p?: Params) => translate('ko', k, p)

test('a project by its name, a folder by its name, the root in words; never a path', () => {
  expect(accessChangedText(en, { places: [{ name: 'Quote prep', project: true, change: 'gained' }] }, 'projects/Quote prep')).toBe('You can now open the project “Quote prep”.')
  expect(accessChangedText(ko, { places: [{ name: 'Quote prep', project: true, change: 'gained' }] }, 'projects/Quote prep')).toBe('이제 “Quote prep” 프로젝트를 열 수 있어요.')
  expect(accessChangedText(en, { places: [{ name: 'Sales', change: 'lost' }, { name: '', change: 'changed' }] }, 'groups/Sales, /')).toBe('You can no longer open the folder “Sales”. Your access to the team’s files changed.')
})

test('more than three places: three named, the rest counted', () => {
  const places = ['A', 'B', 'C', 'D', 'E'].map((name) => ({ name, change: 'gained' as const }))
  expect(accessChangedText(en, { places }, '')).toBe('You can now open the folder “A”, the folder “B”, the folder “C” and 2 more.')
})

test('nothing for the person who made the change; an older server: the paths line', () => {
  expect(accessChangedText(en, { self: true, places: [{ name: 'Quote prep', project: true, change: 'gained' }] }, 'projects/Quote prep')).toBeNull()
  expect(accessChangedText(en, undefined, 'groups/finance')).toBe('Your folder access changed: groups/finance')
  expect(accessChangedText(en, undefined, '')).toBeNull()
})
