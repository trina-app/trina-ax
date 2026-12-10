// The composer's AI picker (components/chat/EngineMenu.tsx showsEnginePicker, AI parity QA AP-032, 2026-11-20): it shows
// with two or more engines, or with one engine that has two or more models. With one engine it lists "Default model"
// and that engine's models (no engine row; "Default model" takes a pick back, gap QA 2026-12-02). This supersedes the owner's 2026-11-12 rule (QA TC-182: one
// engine, no picker however many models).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Attachment, EngineId } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import Composer from '../../src/components/chat/Composer'
import { engineModelLabel, showsEnginePicker } from '../../src/components/chat/EngineMenu'
import { CHAT } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const g = globalThis as Record<string, unknown>
const before = useLocaleStore.getState().locale
const realFetch = globalThis.fetch
beforeAll(() => {
  installDom()
  // a computer: a mouse, a wide window (the picker sits in the row under the box)
  g.matchMedia = (q: string) => ({ matches: q === '(pointer: fine)' || q.includes('min-width'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  useLocaleStore.setState({ locale: 'ko' })
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'not_found', message: 'not here' } }), { status: 404, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: before })
})

const m = (id: string) => ({ id, label: id })
const ONE_MODEL = { 'claude-code': [m('sonnet')] }
const TWO_MODELS = { 'claude-code': [m('opus'), m('sonnet')] }
const THREE_MODELS = { 'claude-code': [m('opus'), m('sonnet'), m('haiku')] }

/** the number of rows in the picker (null: no picker) in the composer of someone who may pick the engine (onEngine given), with these engines and models */
const pickerRows = async (engines: EngineId[], models: Partial<Record<EngineId, { id: string; label: string }[]>>) => {
  const box = await mount(
    <Composer draftId="new" ensureChat={async () => CHAT} running={false} onSend={async (_t: string, _a: Attachment[]) => {}} onStop={async () => {}}
      engine={{ engine: undefined, model: undefined }} onEngine={() => {}} engines={engines} models={models} />,
  )
  try {
    const picker = box.find('engine-picker')
    if (!picker) return null
    // open: its rows (per engine its "Default model" and each model)
    await box.click(picker)
    return box.get('model-list').querySelectorAll('[role="option"]').length
  } finally {
    await box.unmount()
  }
}

describe('showsEnginePicker', () => {
  test('no engine, or one engine with one model or none: no picker', () => {
    expect(showsEnginePicker([])).toBe(false)
    expect(showsEnginePicker(['claude-code'])).toBe(false)
    expect(showsEnginePicker(['claude-code'], ONE_MODEL)).toBe(false)
    expect(showsEnginePicker(['api'], { api: [m('claude-sonnet-4-5')] })).toBe(false)
  })
  test('one engine with two or more models: the picker (AP-032)', () => {
    expect(showsEnginePicker(['claude-code'], TWO_MODELS)).toBe(true)
    expect(showsEnginePicker(['claude-code'], THREE_MODELS)).toBe(true)
  })
  test('two or more engines: the picker', () => {
    expect(showsEnginePicker(['claude-code', 'codex'])).toBe(true)
    expect(showsEnginePicker(['claude-code', 'codex', 'api'])).toBe(true)
  })
})

describe('the composer (a computer)', () => {
  test('one engine with one model: no picker', async () => expect(await pickerRows(['claude-code'], ONE_MODEL)).toBeNull())
  test('one engine with three models: the picker with "Default model" and the 3 models (no engine row)', async () => expect(await pickerRows(['claude-code'], THREE_MODELS)).toBe(4))
  test('a model picked: "Default model" takes it back (the pick goes to no model), and is ticked while none is picked', async () => {
    const picks: unknown[] = []
    const box = await mount(
      <Composer draftId="new" ensureChat={async () => CHAT} running={false} onSend={async (_t: string, _a: Attachment[]) => {}} onStop={async () => {}}
        engine={{ engine: 'claude-code', model: 'sonnet' }} onEngine={(p) => { picks.push(p) }} engines={['claude-code']} models={THREE_MODELS} />,
    )
    try {
      await box.click(box.find('engine-picker')!)
      const row = box.find('engine-default-model')!
      expect(row.getAttribute('aria-selected')).toBe('false')
      await box.click(row)
      expect(picks).toEqual([{ engine: 'claude-code', model: null }])
    } finally {
      await box.unmount()
    }
  })
  // (docs/decisions/20261208-engine-picker-t3-style.md: the engines are a rail now, the list shows the rail's engine's
  // models without a "Default model" row per engine)
  test('two engines: the picker, the rail\'s engine\'s 3 models', async () => expect(await pickerRows(['claude-code', 'codex'], THREE_MODELS)).toBe(3))
})

describe('the picker button names a model once (QA 12-03 gap-picker: "Claude · Claude Sonnet")', () => {
  test('a model whose name starts with the engine\'s reads alone; another keeps the engine before it', () => {
    expect(engineModelLabel('claude-code', 'Claude Sonnet')).toBe('Claude Sonnet')
    expect(engineModelLabel('claude-code', 'Claude Opus 5.5')).toBe('Claude Opus 5.5')
    expect(engineModelLabel('claude-code', 'claude')).toBe('claude')
    expect(engineModelLabel('claude-code', 'Sonnet')).toBe('Claude · Sonnet')
    expect(engineModelLabel('codex', 'GPT-5.5')).toBe('ChatGPT · GPT-5.5')
    expect(engineModelLabel('codex', 'ChatGPT 5')).toBe('ChatGPT 5')
    expect(engineModelLabel('api', 'Qwen 3')).toBe('API · Qwen 3')
    expect(engineModelLabel('claude-code', null)).toBe('Claude')
    // "Claudette" is not "Claude …"
    expect(engineModelLabel('claude-code', 'Claudette')).toBe('Claude · Claudette')
  })
})
