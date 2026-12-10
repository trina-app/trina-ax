// The AI picker like T3 Code's (docs/decisions/20261208-engine-picker-t3-style.md): the rail of engines (favourites
// first, each with where it runs), the rail's engine's models with search, ⌘1…⌘4, a star and "Show more", the current
// model's reasoning levels, and the admin's rules (no picker for someone who may not pick; one engine: no rail).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import type { Attachment, EngineId } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { useEngines } from '../../src/store/engines'
import Composer, { type EngineChoice } from '../../src/components/chat/Composer'
import { levelsFor, listedModels, MODELS_SHOWN, pickerButtonText } from '../../src/components/chat/ModelPicker'
import { CHAT } from './fixtures'
import { FakeEvent, installDom, mount, removeDom, type Mounted } from './dom-host'

const g = globalThis as Record<string, unknown>
const before = useLocaleStore.getState().locale
const realFetch = globalThis.fetch
beforeAll(() => {
  installDom()
  g.matchMedia = (q: string) => ({ matches: q === '(pointer: fine)' || q.includes('min-width'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'not_found', message: 'not here' } }), { status: 404, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: before })
})
const LEVELS = ['quick', 'normal', 'thorough'] as const
beforeEach(() => {
  try { localStorage.removeItem('modelPicker.favorites') } catch {}
  useEngines.setState({ loaded: true, canChoose: true, effort: { 'claude-code': true, codex: true }, efforts: { 'claude-code': [...LEVELS], codex: [...LEVELS] }, billing: { 'claude-code': 'limit' }, defaultEffort: null, defaultEngine: 'claude-code' })
})

const m = (id: string, label = id) => ({ id, label })
// more models than "Show more" folds, to exercise it, search and the shortcuts
const CODEX = [m('gpt-5.5', 'GPT-5.5'), m('gpt-5.5-mini', 'GPT-5.5 mini'), m('gpt-5.4', 'GPT-5.4'), m('gpt-5.4-mini', 'GPT-5.4 mini'),
  m('gpt-5.3', 'GPT-5.3'), m('gpt-5.2', 'GPT-5.2'), m('gpt-5.1', 'GPT-5.1'), m('gpt-5', 'GPT-5')]
const MODELS: Partial<Record<EngineId, ReturnType<typeof m>[]>> = { 'claude-code': [m('opus', 'Claude Opus'), m('sonnet', 'Claude Sonnet'), m('haiku', 'Claude Haiku')], codex: CODEX, api: [m('gpt-x', 'House model')] }

const composer = (o: { engines: EngineId[]; engine: EngineChoice; picks?: EngineChoice[]; onEngine?: boolean }) => mount(
  <Composer draftId="new" ensureChat={async () => CHAT} running={false} onSend={async (_t: string, _a: Attachment[]) => {}} onStop={async () => {}}
    engine={o.engine} onEngine={o.onEngine === false ? undefined : (e) => o.picks?.push(e)} engines={o.engines} models={MODELS} />,
)
const options = (box: Mounted) => [...box.get('model-list').querySelectorAll('[data-testid="model-option"]')].map((b) => b.getAttribute('data-model'))
const key = (box: Mounted, k: string, more: Record<string, boolean> = {}) => act(async () => {
  const e = new FakeEvent('keydown', { bubbles: true, cancelable: true, key: k })
  Object.assign(e, { metaKey: false, ctrlKey: false, altKey: false, ...more })
  box.get('model-search').dispatchEvent(e as never)
})

describe('the parts', () => {
  test('rail: favourites, then each engine this person may use, with where it runs', async () => {
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'claude-code', model: 'opus' }, picks: [] })
    try {
      await box.click('engine-picker')
      const rail = box.get('engine-rail')
      expect([...rail.querySelectorAll('[role="tab"]')].map((b) => b.getAttribute('data-testid'))).toEqual(['rail-fav', 'rail-claude-code', 'rail-codex'])
      expect(box.get('rail-claude-code').getAttribute('aria-label')).toBe("Claude · Runs on the team's server")
      expect(box.get('rail-claude-code').getAttribute('aria-selected')).toBe('true')
      expect(box.get('engine-where').textContent).toContain("Runs on the team's server")
      await box.click('rail-codex')
      expect(options(box)).toEqual(CODEX.slice(0, MODELS_SHOWN).map((x) => x.id))
    } finally { await box.unmount() }
  })

  test('a model pick keeps the level; the current one is ticked; Show more lists the rest', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'codex', model: 'gpt-5.5', effort: 'thorough' }, picks })
    try {
      await box.click('engine-picker')
      expect(box.get('model-list').querySelector('[aria-selected="true"]')!.getAttribute('data-model')).toBe('gpt-5.5')
      await box.click('model-more')
      expect(options(box)).toHaveLength(CODEX.length)
      const older = [...box.get('model-list').querySelectorAll('[data-testid="model-option"]')].find((b) => b.getAttribute('data-model') === 'gpt-5')!
      await box.click(older)
      expect(picks).toEqual([{ engine: 'codex', model: 'gpt-5', effort: 'thorough' }])
      // the panel closes on a pick
      expect(box.find('engine-list')).toBeNull()
    } finally { await box.unmount() }
  })

  test('another engine: the level goes along', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'codex', model: 'gpt-5.5', effort: 'quick' }, picks })
    try {
      await box.click('engine-picker')
      await box.click('rail-claude-code')
      await box.click(box.get('model-list').querySelector('[data-testid="model-option"]')!)
      expect(picks).toEqual([{ engine: 'claude-code', model: 'opus', effort: 'quick' }])
    } finally { await box.unmount() }
  })

  test('search: every word in the name or id; nothing found says so', async () => {
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'codex', model: null }, picks: [] })
    try {
      await box.click('engine-picker')
      await box.type('model-search', '5.4 mini')
      expect(options(box)).toEqual(['gpt-5.4-mini'])
      await box.type('model-search', 'mini')
      expect(options(box)).toEqual(['gpt-5.5-mini', 'gpt-5.4-mini'])
      await box.type('model-search', 'opus')
      expect(box.find('model-none')).not.toBeNull()
    } finally { await box.unmount() }
  })

  test('in a browser: no ⌘ hints and ⌘1 is left to the browser (its tabs)', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'codex', model: null }, picks })
    try {
      await box.click('engine-picker')
      expect(box.get('model-list').querySelectorAll('kbd')).toHaveLength(0)
      await key(box, '1', { metaKey: true })
      expect(picks).toHaveLength(0)
      // a modal dialog
      expect(box.get('engine-list').getAttribute('aria-modal')).toBe('true')
    } finally { await box.unmount() }
  })

  test('the desktop app: ⌘1…⌘4 pick the first four; Enter picks the highlighted one', async () => {
    const picks: EngineChoice[] = []
    g.mycelDesktop = { bridgeVersion: 1 }
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'codex', model: null }, picks })
    try {
      await box.click('engine-picker')
      const kbd = [...box.get('model-list').querySelectorAll('kbd')].map((k) => k.textContent)
      expect(kbd).toHaveLength(4)
      await key(box, '3', { metaKey: true })
      expect(picks.at(-1)).toMatchObject({ engine: 'codex', model: 'gpt-5.4' })
      // a fifth has no shortcut
      await box.click('engine-picker')
      await key(box, '5', { ctrlKey: true })
      expect(picks).toHaveLength(1)
      await key(box, 'ArrowDown')
      await key(box, 'Enter')
      expect(picks.at(-1)).toMatchObject({ model: 'gpt-5.5-mini' })
    } finally { delete g.mycelDesktop; await box.unmount() }
  })

  test('a star keeps a model in the favourites tab', async () => {
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'claude-code', model: 'opus' }, picks: [] })
    try {
      await box.click('engine-picker')
      await box.click('rail-fav')
      expect(box.get('model-none').textContent).toContain('Star a model')
      await box.click('rail-codex')
      const star = box.get('model-list').querySelectorAll('[data-testid="model-star"]')[1]!
      expect(star.getAttribute('aria-label')).toBe('Add GPT-5.5 mini to favorites')
      await box.click(star)
      await box.click('rail-fav')
      expect(options(box)).toEqual(['gpt-5.5-mini'])
    } finally { await box.unmount() }
  })
})

describe('reasoning', () => {
  test('the server engine: Low, Medium, High; a pick keeps the model; the button names model and level', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'claude-code', model: 'opus', effort: 'thorough' }, picks })
    try {
      expect(box.get('engine-picker').textContent).toContain('Opus · High')
      await box.click('engine-picker')
      const levels = [...box.get('effort-row').querySelectorAll('[role="option"]')].map((b) => b.getAttribute('data-testid'))
      expect(levels).toEqual(LEVELS.map((e) => `effort-${e}`))
      await box.click('effort-quick')
      expect(picks).toEqual([{ engine: 'claude-code', model: 'opus', effort: 'quick' }])
    } finally { await box.unmount() }
  })

  test('nothing chosen: Medium ticked', async () => {
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'claude-code', model: 'opus' }, picks: [] })
    try {
      await box.click('engine-picker')
      expect(box.get('effort-normal').getAttribute('aria-selected')).toBe('true')
    } finally { await box.unmount() }
  })

  test('the API engine takes none', async () => {
    useEngines.setState({ effort: {}, efforts: {} })
    const box = await composer({ engines: ['claude-code', 'api'], engine: { engine: 'api', model: 'gpt-x' }, picks: [] })
    try {
      await box.click('engine-picker')
      expect(box.find('effort-none')).not.toBeNull()
      expect(box.get('engine-picker').textContent).toContain('House model')
    } finally { await box.unmount() }
  })

  test('levelsFor, listedModels and the button text', () => {
    expect(levelsFor('codex', { codex: [...LEVELS] })).toEqual([...LEVELS])
    expect(levelsFor('api', {})).toEqual([])
    expect(levelsFor(undefined, { codex: [...LEVELS] })).toEqual([])
    expect(listedModels({ tab: 'codex', models: MODELS, favorites: [], query: '', more: false, engines: ['codex'] })).toHaveLength(MODELS_SHOWN)
    expect(listedModels({ tab: 'fav', models: MODELS, favorites: ['codex|gpt-5.5', 'codex|gone'], query: '', more: false, engines: ['codex'] }).map((x) => x.model.id)).toEqual(['gpt-5.5'])
    expect(pickerButtonText({ engine: 'claude-code', model: 'opus', models: MODELS, level: 'High', fallback: 'Default AI' })).toBe('Opus · High')
    expect(pickerButtonText({ engine: undefined, model: undefined, models: MODELS, level: null, fallback: 'Default AI' })).toBe('Default AI')
  })
})

describe('the admin\'s rules', () => {
  test('someone who may not pick: no picker at all', async () => {
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: undefined, model: undefined }, onEngine: false })
    try { expect(box.find('engine-picker')).toBeNull() } finally { await box.unmount() }
  })
  test('one engine with its models: no rail, "Default model" first, then the models (AP-032)', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code'], engine: { engine: 'claude-code', model: 'sonnet' }, picks })
    try {
      await box.click('engine-picker')
      expect(box.find('engine-rail')).toBeNull()
      expect(box.get('engine-default-model').getAttribute('aria-selected')).toBe('false')
      expect(options(box)).toEqual(['opus', 'sonnet', 'haiku'])
      await box.click('engine-default-model')
      expect(picks).toEqual([{ engine: 'claude-code', model: null }])
    } finally { await box.unmount() }
  })
  test('the billing hint stays under each Claude model', async () => {
    const box = await composer({ engines: ['claude-code', 'codex'], engine: { engine: 'claude-code', model: 'opus' }, picks: [] })
    try {
      await box.click('engine-picker')
      expect(box.get('model-list').textContent).toContain('Smartest')
    } finally { await box.unmount() }
  })
})
