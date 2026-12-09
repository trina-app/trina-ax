// The phone app's share sheet (components/ShareInSheet.tsx) while the team hides its chat rooms (lib/teamChat.ts;
// docs/decisions/20261209-simple-member-ui.md): "Ask <AI>" alone, no rooms, no DMs and no search for them; shown, the
// rooms are listed as before.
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

const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const me = (teamChat?: 'hidden') => ({ user: { id: ME.id, name: ME.name, role: 'member' }, team: { name: 'Acme', ...(teamChat ? { teamChat } : {}) } }) as unknown as Me
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  useRooms.setState({ rooms: [room({ name: 'Marketing' }), room({ kind: 'dm', name: null, groupId: null, memberCount: 2, peers: [BEN] })], loaded: true, failed: null })
})
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }); useSession.setState({ status }); useShareIn.setState({ share: null }) })

const sheet = async (teamChat?: 'hidden') => {
  useSession.setState({ status: { kind: 'signed-in', me: me(teamChat) } } as never)
  useShareIn.setState({ share: { shareId: `s-${teamChat ?? 'shown'}`, files: [], leftOut: [], text: 'a link https://example.com' } as never })
  return mount(<MemoryRouter><ShareInSheet /></MemoryRouter>)
}

test('hidden: Ask alone, no rooms or DMs, no search', async () => {
  const m = await sheet('hidden')
  try {
    await m.until(() => m.find('share-in-ask'), 'the sheet')
    expect(m.find('share-in-room')).toBeNull()
    expect(m.find('share-in-search')).toBeNull()
  } finally { await m.unmount() }
})

test('shown: the rooms and DMs as before', async () => {
  const m = await sheet()
  try {
    await m.until(() => m.find('share-in-room'), 'the rooms')
    expect(m.find('share-in-search')).not.toBeNull()
  } finally { await m.unmount() }
})
