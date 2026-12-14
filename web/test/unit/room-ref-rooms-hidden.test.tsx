// The rooms a picker offers while the team hides its general rooms and DMs (lib/rooms.ts roomsOffered; docs/decisions/
// 20261209-simple-member-ui.md): a project's own rooms only, the same rule for the AI chat box's "#" list
// (components/chat/RoomRefMenu.tsx), Send to room, the share sheet and Settings › Connectors' "Add to a conversation".
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { useEffect, useRef } from 'react'
import type { Me } from '@mycel/shared/api'
import { useRoomRefMenu } from '../../src/components/chat/RoomRefMenu'
import { roomsOffered } from '../../src/lib/rooms'
import { useLocaleStore } from '../../src/i18n'
import { useRooms } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'
import { BEN, ME, room } from './rooms-fixtures'

const GENERAL = room({ name: 'marketing' })
const DM = room({ kind: 'dm', name: null, groupId: null, memberCount: 2, peers: [BEN] })
const PROJECT = room({ kind: 'group', name: 'launch', projectRoom: true } as never)
const me = (teamChat?: 'hidden') => ({ user: { id: ME.id, name: ME.name, role: 'member' }, team: { name: 'Acme', ...(teamChat ? { teamChat } : {}) } }) as unknown as Me
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  useRooms.setState({ rooms: [GENERAL, DM, PROJECT], loaded: true, failed: null })
})
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }); useSession.setState({ status }) })

test('roomsOffered: every room, or a project\'s own rooms only while hidden', () => {
  expect(roomsOffered([GENERAL, DM, PROJECT], false).map((r) => r.id)).toEqual([GENERAL.id, DM.id, PROJECT.id])
  expect(roomsOffered([GENERAL, DM, PROJECT], true).map((r) => r.id)).toEqual([PROJECT.id])
})

/** the "#" list right after "#" is typed: the box's caret at 1 */
function Box() {
  const input = useRef({ selectionStart: 1, selectionEnd: 1, setSelectionRange: () => {} } as unknown as HTMLTextAreaElement)
  const menu = useRoomRefMenu({ text: '#', setText: () => {}, input })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => menu.track(), [])
  return <>{menu.list}</>
}
const options = async (teamChat?: 'hidden') => {
  useSession.setState({ status: { kind: 'signed-in', me: me(teamChat) } } as never)
  const m = await mount(<Box />)
  try {
    await m.until(() => m.find('room-ref-option'), 'the "#" list')
    return Array.from(m.container.querySelectorAll('[data-testid="room-ref-option"]')).map((e) => e.textContent ?? '')
  } finally { await m.unmount() }
}

test('the AI chat box\'s "#" list: hidden, the project room alone; shown, every room', async () => {
  const hidden = await options('hidden')
  expect(hidden).toHaveLength(1)
  expect(hidden[0]).toContain('launch')
  const shown = await options()
  expect(shown).toHaveLength(3)
})
