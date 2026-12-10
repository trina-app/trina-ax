// The chat's folder chip (docs/decisions/20261209-folder-chip-icon.md): one icon until a folder is linked, then the
// folder's name; a press asks the desktop app to open its folder panel.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { act } from 'react'
import type { DesktopFolderChip } from '@mycel/shared'
import { useLocaleStore } from '../../src/i18n'
import { FolderChip } from '../../src/components/chat/FolderChip'
import { installDom, mount, removeDom } from './dom-host'

let push: ((c: DesktopFolderChip) => void) | undefined
const opened: unknown[] = []
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  ;(globalThis as Record<string, unknown>).mycelDesktop = {
    bridgeVersion: 1,
    terminalChat: {
      version: 1,
      composerBox: () => {},
      openFolder: (box: unknown) => opened.push(box),
      chip: async () => ({ name: 'shop', dot: false, running: 0, canLink: true, auto: false }),
      onChip: (cb: (c: DesktopFolderChip) => void) => { push = cb; return () => { push = undefined } },
      output: async () => null,
    },
  }
})
afterAll(() => {
  delete (globalThis as Record<string, unknown>).mycelDesktop
  removeDom()
})

describe('folder chip', () => {
  test('a press asks the app to open the folder panel', async () => {
    const m = await mount(<FolderChip />)
    await m.until(() => m.find('chat-folder-chip'), 'the chip')
    await m.click('chat-folder-chip')
    expect(opened.length).toBe(1)
    await m.unmount()
  })
})

describe('folder chip, no folder linked (docs/decisions/20261209-folder-chip-icon.md)', () => {
  test('one icon, no words; its tooltip and name say what it does; linked: the folder name; the count and dot stay', async () => {
    const m = await mount(<FolderChip />)
    await m.until(() => m.find('chat-folder-chip'), 'the chip')
    await act(async () => push?.({ name: null, dot: false, running: 0, canLink: true, auto: false }))
    await m.until(() => !m.find('chat-folder-name'), 'icon only')
    const chip = m.get('chat-folder-chip')
    expect(chip.textContent).toBe('')
    expect(chip.getAttribute('aria-label')).toBe('Link a folder on this computer')
    await act(async () => push?.({ name: null, dot: true, running: 2, canLink: true, auto: false }))
    await m.until(() => m.find('chat-folder-running')?.textContent === '2', 'the count')
    expect(m.find('chat-folder-dot')).toBeTruthy()
    expect(m.get('chat-folder-chip').getAttribute('aria-label')).toBe('Link a folder on this computer · 2 programs running · Something needs you')
    await act(async () => push?.({ name: 'shop', dot: false, running: 0, canLink: true, auto: false }))
    await m.until(() => m.find('chat-folder-name')?.textContent === 'shop', 'the folder name')
    expect(m.get('chat-folder-chip').getAttribute('aria-label')).toBe("This chat's folder: shop")
    await m.unmount()
  })
})
