// Notices never bury a waiting card or the message box (audit 2026-12-02 A1: on a phone three orange conflict notices
// sat over a web-address card and the box, and came back after a reconnect): an event replayed after a reconnect raises
// no toast (one rule in live.ts dispatch, every kind of notice), the same notice twice is one with a count, a conflict
// copy's notice goes by itself, and a phone shows at most two at once.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { ServerEvent } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { Toaster } from '../../src/components/ui'
import { dispatch } from '../../src/store/live'
import { toast, useUi } from '../../src/store/ui'
import { installDom, mount, removeDom } from './dom-host'

const clear = () => { for (const x of useUi.getState().toasts) useUi.getState().dismiss(x.id) }
afterEach(clear)

const conflict = (seq: number): ServerEvent => ({ type: 'files.conflict', seq, at: Date.now(), data: { path: 'shared/QA/plan.txt', copyPath: `shared/QA/plan (copy ${seq}).txt`, by: { id: 'someone', name: 'Mina' } } })
const notice = (seq: number, code: string, message: string, link?: string): ServerEvent => ({ type: 'notice', seq, at: Date.now(), data: { level: 'info', code, message, ...(link ? { link } : {}) } })

describe('a replayed event raises no toast', () => {
  test('conflict copies, access changes, notices with and without a link: nothing when replayed, one toast live', () => {
    const events = [conflict(1), notice(2, 'access_changed', 'shared'), notice(3, 'dev_env_job', 'The job ended', '/'), notice(4, 'project_access_widened', 'Mina added 3 people'), notice(5, 'browser_ask', 'Linear', '/browser-ask/1')]
    for (const ev of events) dispatch(ev, { replay: true })
    expect(useUi.getState().toasts).toEqual([])
    for (const ev of events) dispatch(ev, { replay: false })
    expect(useUi.getState().toasts.length).toBe(events.length)
  })

  test('a conflict copy\'s notice is not sticky: it goes by itself after a long while (the copy is in the files list)', () => {
    dispatch(conflict(9))
    const [x] = useUi.getState().toasts
    expect(x?.sticky).toBeFalsy()
    expect(x?.ms).toBeGreaterThanOrEqual(10_000)
  })
})

describe('the same notice twice is one notice', () => {
  test('same level and words fold into the one on screen with a count; its action is the newest; others stack', () => {
    let opened = ''
    const a = toast({ level: 'warn', text: 'plan.txt changed', fold: true, action: { label: 'Open the copy', run: () => { opened = 'first' } } })
    const b = toast({ level: 'warn', text: 'plan.txt changed', fold: true, action: { label: 'Open the copy', run: () => { opened = 'second' } } })
    toast({ level: 'warn', text: 'plan.txt changed' })
    expect(b).toBe(a)
    let list = useUi.getState().toasts
    expect(list.length).toBe(1)
    expect(list[0]!.count).toBe(3)
    // another level or other words: a notice of its own
    toast({ level: 'info', text: 'plan.txt changed' })
    toast({ level: 'warn', text: 'memo.txt changed' })
    list = useUi.getState().toasts
    expect(list.length).toBe(3)
    // once it is gone, the same words are a new notice again
    useUi.getState().dismiss(a)
    const c = toast({ level: 'warn', text: 'plan.txt changed', fold: true, action: { label: 'Open the copy', run: () => { opened = 'third' } } })
    expect(c).not.toBe(a)
    expect(useUi.getState().toasts.find((x) => x.id === c)?.count).toBeUndefined()
    useUi.getState().toasts.find((x) => x.id === c)!.action!.run()
    expect(opened).toBe('third')
  })

  test('two toasts that each undo their own change never fold (no `fold`): each keeps its Undo', () => {
    let undone = ''
    const a = toast({ level: 'success', text: 'Moved', action: { label: 'Undo', run: () => { undone += 'a' } } })
    const b = toast({ level: 'success', text: 'Moved', action: { label: 'Undo', run: () => { undone += 'b' } } })
    expect(b).not.toBe(a)
    const list = useUi.getState().toasts
    expect(list.length).toBe(2)
    for (const x of list) x.action!.run()
    expect(undone).toBe('ab')
  })

  test('a toast of a group takes the place of the one of its group on screen; other toasts stay', () => {
    let opened = ''
    const other = toast({ level: 'success', text: 'Saved' })
    const a = toast({ level: 'info', text: 'Chat A', group: 'ai-chat', action: { label: 'Open', primary: true, run: () => { opened = 'a' } } })
    const b = toast({ level: 'info', text: 'Chat B', detail: 'Waiting for you', group: 'ai-chat', action: { label: 'Open', primary: true, run: () => { opened = 'b' } } })
    // in its place, under its id
    expect(b).toBe(a)
    const list = useUi.getState().toasts
    expect(list.map((x) => x.text)).toEqual(['Saved', 'Chat B'])
    expect(list[1]!.count).toBeUndefined()
    list[1]!.action!.run()
    expect(opened).toBe('b')
    useUi.getState().dismiss(other)
    useUi.getState().dismiss(b)
  })

  test('a repeat starts its time on screen again', async () => {
    const id = toast({ level: 'info', text: 'Saved', ms: 60 })
    await new Promise((r) => setTimeout(r, 40))
    toast({ level: 'info', text: 'Saved', ms: 60 })
    await new Promise((r) => setTimeout(r, 40))
    expect(useUi.getState().toasts.some((x) => x.id === id)).toBe(true)
    await new Promise((r) => setTimeout(r, 40))
    expect(useUi.getState().toasts.some((x) => x.id === id)).toBe(false)
  })
})

describe('the toast column', () => {
  const locale = useLocaleStore.getState().locale
  beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'en' }) })
  afterAll(() => { removeDom(); useLocaleStore.setState({ locale }) })
  const shown = (phone: boolean) => async () => {
    const media = globalThis.matchMedia
    globalThis.matchMedia = ((q: string) => ({ matches: q === '(min-width: 768px)' ? !phone : false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof matchMedia
    try {
      for (const text of ['one', 'two', 'three', 'four']) toast({ level: 'info', text, sticky: true })
      toast({ level: 'info', text: 'four', sticky: true })
      const m = await mount(<Toaster />)
      try {
        const rows = (globalThis.document as unknown as { querySelectorAll(s: string): { textContent: string }[] }).querySelectorAll('[data-testid="toast"]')
        return { texts: rows.map((r) => r.textContent), count: m.find('toast-count')?.textContent }
      } finally { await m.unmount() }
    } finally { globalThis.matchMedia = media }
  }
  test('a phone shows only the newest two; a computer all of them; a repeat reads ×2', async () => {
    const phone = await shown(true)()
    expect(phone.texts.length).toBe(2)
    expect(phone.texts[0]).toContain('three')
    expect(phone.texts[1]).toContain('four')
    expect(phone.count).toBe('×2')
    clear()
    const wide = await shown(false)()
    expect(wide.texts.length).toBe(4)
  })
})
