// A plain notice ("복사했어요": no action, not sticky, not an error or a warning) has no ✕ of its own: it goes by itself,
// on a tap anywhere on it and on Esc (phone review 12-11). A notice with an action, a sticky one, an error or a warning keeps
// its ✕.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { Modal, Toaster } from '../../src/components/ui'
import { toast, useUi } from '../../src/store/ui'
import { installDom, mount, removeDom } from './dom-host'

beforeAll(() => { installDom() })
afterAll(() => { removeDom() })
afterEach(() => { for (const x of useUi.getState().toasts) useUi.getState().dismiss(x.id) })

test('a plain notice: no ✕, a tap puts it away', async () => {
  toast({ level: 'success', text: '복사했어요' })
  const m = await mount(<Toaster />)
  try {
    const row = m.get('toast')
    expect(m.find('toast-close')).toBeNull()
    expect(row.getAttribute('data-plain')).toBe('')
    await m.click(row)
    await m.until(() => useUi.getState().toasts.length === 0, 'the toast went')
  } finally { await m.unmount() }
})

test('an action, a sticky one, an error and a warning keep their ✕', async () => {
  for (const t of [
    { level: 'success', text: 'Moved', action: { label: 'Undo', run: () => {} } },
    { level: 'info', text: 'Saved', sticky: true },
    { level: 'error', text: 'Could not copy' },
    { level: 'warn', text: 'Almost full' },
  ] as const) {
    toast(t)
    const m = await mount(<Toaster />)
    try {
      expect(m.find('toast-close')).not.toBeNull()
      expect(m.get('toast').getAttribute('data-plain')).toBeNull()
    } finally {
      await m.unmount()
      for (const x of useUi.getState().toasts) useUi.getState().dismiss(x.id)
    }
  }
})

test('Esc puts the plain notices away and keeps the others', async () => {
  toast({ level: 'success', text: '복사했어요' })
  toast({ level: 'error', text: 'Could not copy' })
  const m = await mount(<Toaster />)
  try {
    const ev = new (globalThis as unknown as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent('keydown', { key: 'Escape' })
    document.dispatchEvent(ev)
    await m.until(() => useUi.getState().toasts.length === 1, 'the plain one went')
    expect(useUi.getState().toasts[0]!.text).toBe('Could not copy')
  } finally { await m.unmount() }
})

const esc = (target?: EventTarget) => {
  const ev = new (globalThis as unknown as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  ;(target ?? document).dispatchEvent(ev)
}

test('Esc with a Modal open is the Modal\'s: the plain notice stays', async () => {
  toast({ level: 'success', text: '복사했어요' })
  const m = await mount(<><Toaster /><Modal open onClose={() => {}} title="설정"><p>…</p></Modal></>)
  try {
    await m.settle()
    esc()
    await m.settle(50)
    expect(useUi.getState().toasts.map((x) => x.text)).toEqual(['복사했어요'])
  } finally { await m.unmount() }
})

test('Esc typed in a field is the field\'s: the plain notice stays', async () => {
  toast({ level: 'success', text: '복사했어요' })
  const m = await mount(<><Toaster /><input data-testid="field" /></>)
  try {
    esc(m.get('field') as unknown as EventTarget)
    await m.settle(50)
    expect(useUi.getState().toasts.map((x) => x.text)).toEqual(['복사했어요'])
  } finally { await m.unmount() }
})
