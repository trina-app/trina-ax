// The phone app's share sheet (components/ShareInSheet.tsx) while the team hides its general rooms and DMs
// (lib/teamChat.ts; docs/decisions/20261209-simple-member-ui.md): "Ask <AI>" and a project's own rooms only; shown, every
// room as before.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import ShareInSheet from '../../src/components/ShareInSheet'
import { useLocaleStore } from '../../src/i18n'
import { useRooms } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import { useShareIn } from '../../src/store/shareIn'
import { installDom, mount, removeDom } from './dom-host'
import { BEN, ME, room } from './rooms-fixtures'

const PROJECT_ROOM = room({ kind: 'group', name: 'Launch', projectRoom: true } as never)
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const me = (teamChat?: 'hidden') => ({ user: { id: ME.id, name: ME.name, role: 'member' }, team: { name: 'Acme', ...(teamChat ? { teamChat } : {}) } }) as unknown as Me
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  useRooms.setState({ rooms: [room({ name: 'Marketing' }), room({ kind: 'dm', name: null, groupId: null, memberCount: 2, peers: [BEN] }), PROJECT_ROOM], loaded: true, failed: null })
})
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }); useSession.setState({ status }); useShareIn.setState({ share: null }) })

const sheet = async (teamChat?: 'hidden') => {
  useSession.setState({ status: { kind: 'signed-in', me: me(teamChat) } } as never)
  useShareIn.setState({ share: { shareId: `s-${teamChat ?? 'shown'}`, files: [], leftOut: [], text: 'a link https://example.com' } as never })
  return mount(<MemoryRouter><ShareInSheet /></MemoryRouter>)
}

test('hidden: Ask and the project room only, no general room or DM', async () => {
  const m = await sheet('hidden')
  try {
    await m.until(() => m.find('share-in-room'), 'the project room')
    expect(m.find('share-in-ask')).not.toBeNull()
    expect(m.get('share-in-room').getAttribute('data-room-id')).toBe(PROJECT_ROOM.id)
    expect(m.find('share-in-search')).not.toBeNull()
  } finally { await m.unmount() }
})

test('shown: the rooms and DMs as before', async () => {
  const m = await sheet()
  try {
    await m.until(() => m.find('share-in-room'), 'the rooms')
    expect(m.find('share-in-search')).not.toBeNull()
  } finally { await m.unmount() }
})
