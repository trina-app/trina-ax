// Demo QA 12-07: a free-roam suggestion leaves no "/social-posts" draft in Home's box; a mention row whose line starts
// with the mention has no second "@" ("@ @이미나"); Activity's faces read the directory, so they show photos when
// Activity is the first screen opened.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { installDom, mount, removeDom } from './dom-host'
import { clearHomeDraft } from '../../src/components/demo/FreeRoam'
import { Face, startsWithMention } from '../../src/components/settings/RoomNoticeRow'
import { readDraft, writeDraft } from '../../src/lib/localData'
import { draftBaseKey } from '../../src/lib/provenance'
import { usePeople } from '../../src/store/people'

beforeAll(() => { installDom() })
afterAll(() => { removeDom() })

describe('demo QA 12-07', () => {
  test('a suggestion sent as a new chat drops what Team skills put in Home\'s box, and only that', () => {
    writeDraft('u1', 'new', '/social-posts ')
    writeDraft('u1', draftBaseKey('new'), '/social-posts ')
    writeDraft('u1', 'project:p1', 'kept')
    clearHomeDraft('u1')
    expect(readDraft('u1', 'new')).toBe('')
    expect(readDraft('u1', draftBaseKey('new'))).toBe('')
    expect(readDraft('u1', 'project:p1')).toBe('kept')
  })

  test('the "@" mark only where the line does not start with the mention', () => {
    expect(startsWithMention('@이미나 환영해요!')).toBe(true)
    expect(startsWithMention('  @Mina Lee welcome')).toBe(true)
    expect(startsWithMention('Thanks @Mina Lee')).toBe(false)
  })

  test('an Activity face reads the directory when nothing has yet', async () => {
    let loads = 0
    const realLoad = usePeople.getState().load
    usePeople.setState({ loaded: false, people: null, byId: {}, load: async () => { loads++ } })
    try {
      const m = await mount(<Face room={{ fromId: 'sara', from: 'Sara Jensen' } as never} />)
      await m.settle()
      expect(loads).toBeGreaterThan(0)
      await m.unmount()
    } finally { usePeople.setState({ load: realLoad }) }
  })
})
