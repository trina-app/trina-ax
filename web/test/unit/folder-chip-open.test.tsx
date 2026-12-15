// The chat's folder chip (docs/decisions/20261209-folder-chip-icon.md, 20261212-folder-chip-when-needed.md): shown only
// while a program the AI started runs, something needs the person (the dot) or the chat is in GitHub mode; a press asks
// the desktop app to open its folder panel.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { act } from 'react'
import type { DesktopFolderChip } from '@mycel/shared'
import { useLocaleStore } from '../../src/i18n'
import { FolderChip } from '../../src/components/chat/FolderChip'
import { installDom, mount, removeDom } from './dom-host'

let push: ((c: DesktopFolderChip) => void) | undefined
const opened: unknown[] = []
let first: DesktopFolderChip = { name: 'shop', dot: false, running: 1, canLink: true, auto: false }
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  ;(globalThis as Record<string, unknown>).mycelDesktop = {
    bridgeVersion: 1,
    terminalChat: {
      version: 1,
      composerBox: () => {},
      openFolder: (box: unknown) => opened.push(box),
      chip: async () => first,
      onChip: (cb: (c: DesktopFolderChip) => void) => { push = cb; return () => { push = undefined } },
      output: async () => null,
    },
  }
})
afterAll(() => {
  delete (globalThis as Record<string, unknown>).mycelDesktop
  removeDom()
})

const idle: DesktopFolderChip = { name: 'shop', dot: false, running: 0, canLink: true, auto: false }

describe('folder chip', () => {
  test('a press asks the app to open the folder panel', async () => {
    const m = await mount(<FolderChip />)
    await m.until(() => m.find('chat-folder-chip'), 'the chip')
    await m.click('chat-folder-chip')
    expect(opened.length).toBe(1)
    await m.unmount()
  })
})

describe('folder chip, only when it matters (docs/decisions/20261212-folder-chip-when-needed.md)', () => {
  test('hidden in an idle chat with a linked folder', async () => {
    first = idle
    const m = await mount(<FolderChip />)
    // the first answer has come in: still nothing
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    expect(m.find('chat-folder-chip')).toBeFalsy()
    // an older app without the github field: not GitHub
    await act(async () => push?.({ ...idle, github: false }))
    expect(m.find('chat-folder-chip')).toBeFalsy()
    await m.unmount()
  })

  test('running: the folder name and the count; it goes when the program stops', async () => {
    first = idle
    const m = await mount(<FolderChip />)
    await act(async () => push?.({ ...idle, running: 2 }))
    await m.until(() => m.find('chat-folder-running')?.textContent === '2', 'the count')
    expect(m.get('chat-folder-name').textContent).toBe('shop')
    expect(m.get('chat-folder-chip').getAttribute('aria-label')).toBe("This chat's folder: shop · 2 programs running")
    await act(async () => push?.(idle))
    await m.until(() => !m.find('chat-folder-chip'), 'hidden again')
    await m.unmount()
  })

  test('the dot: something needs the person, with or without a folder', async () => {
    first = idle
    const m = await mount(<FolderChip />)
    await act(async () => push?.({ ...idle, dot: true }))
    await m.until(() => m.find('chat-folder-dot'), 'the dot')
    expect(m.get('chat-folder-chip').getAttribute('aria-label')).toBe("This chat's folder: shop · Something needs you")
    await act(async () => push?.({ name: null, dot: true, running: 0, canLink: true, auto: false }))
    await m.until(() => !m.find('chat-folder-name'), 'icon only')
    expect(m.get('chat-folder-chip').getAttribute('aria-label')).toBe('This chat has no folder yet · Something needs you')
    await m.unmount()
  })

  test('GitHub mode: shown with nothing running and nothing waiting', async () => {
    first = idle
    const m = await mount(<FolderChip />)
    await act(async () => push?.({ ...idle, github: true }))
    await m.until(() => m.find('chat-folder-chip'), 'the chip')
    expect(m.get('chat-folder-name').textContent).toBe('shop')
    expect(m.find('chat-folder-running')).toBeFalsy()
    expect(m.find('chat-folder-dot')).toBeFalsy()
    await m.unmount()
  })
})

describe('no folder linked: "Link folder" (docs/decisions/20261215-chat-any-folder.md: nothing else asks for one)', () => {
  test('shown with its label; a press opens the panel; gone once a folder is linked', async () => {
    first = { name: null, dot: false, running: 0, canLink: true, auto: false }
    const m = await mount(<FolderChip />)
    await m.until(() => m.find('chat-folder-link'), 'the link chip')
    expect(m.get('chat-folder-link').textContent).toBe('Link folder')
    expect(m.get('chat-folder-chip').getAttribute('aria-label')).toBe('Link folder · This chat has no folder yet')
    const before = opened.length
    await m.click('chat-folder-chip')
    expect(opened.length).toBe(before + 1)
    await act(async () => push?.(idle))
    await m.until(() => !m.find('chat-folder-chip'), 'hidden once linked')
    await m.unmount()
  })

  test('a chat that cannot link a folder shows nothing; compact shows the icon only', async () => {
    first = { name: null, dot: false, running: 0, canLink: false, auto: false }
    const m = await mount(<FolderChip />)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    expect(m.find('chat-folder-chip')).toBeFalsy()
    await m.unmount()
    first = { name: null, dot: false, running: 0, canLink: true, auto: false }
    const c = await mount(<FolderChip compact />)
    await c.until(() => c.find('chat-folder-chip'), 'the icon')
    expect(c.find('chat-folder-link')).toBeFalsy()
    await c.unmount()
  })
})
