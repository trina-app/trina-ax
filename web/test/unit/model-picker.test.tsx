// The AI picker like T3 Code's (docs/decisions/20261208-engine-picker-t3-style.md): the rail of engines (favourites
// first, each with where it runs), the rail's engine's models with search, ⌘1…⌘4, a star and "Show more", the current
// model's reasoning levels, the footer with the permission mode, and the admin's rules (no picker for someone who may
// not pick; one engine: no rail).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import type { Attachment, EngineId } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { useEngines } from '../../src/store/engines'
import Composer, { type EngineChoice } from '../../src/components/chat/Composer'
import { levelsFor, listedModels, MODELS_SHOWN, pickerButtonText } from '../../src/components/chat/ModelPicker'
import type { DevMode } from '../../src/components/chat/DevModePicker'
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
const ALL5 = ['quick', 'normal', 'thorough', 'xhigh', 'max'] as const
beforeEach(() => {
  try { localStorage.removeItem('modelPicker.favorites') } catch {}
  useEngines.setState({ loaded: true, canChoose: true, effort: { 'claude-code': true, 'local-claude': true }, efforts: { 'claude-code': ['quick', 'normal', 'thorough'], 'local-claude': [...ALL5] }, billing: { 'claude-code': 'limit' }, defaultEffort: null, defaultEngine: 'claude-code' })
})

const m = (id: string, label = id, efforts?: string[]) => ({ id, label, ...(efforts ? { efforts: efforts as never } : {}) })
const LOCAL = [m('claude-opus-5-5', 'Claude Opus 5.5'), m('claude-sonnet-5-5', 'Claude Sonnet 5.5'), m('claude-fable-5-2', 'Claude Fable 5.2'), m('claude-haiku-5-5', 'Claude Haiku 5.5'),
  m('claude-opus-5', 'Claude Opus 5'), m('claude-sonnet-5', 'Claude Sonnet 5'), m('claude-opus-4-6', 'Claude Opus 4.6', ['quick', 'normal', 'thorough', 'max']), m('claude-haiku-4-5', 'Claude Haiku 4.5', [])]
const MODELS: Partial<Record<EngineId, ReturnType<typeof m>[]>> = { 'claude-code': [m('opus', 'Claude Opus'), m('sonnet', 'Claude Sonnet'), m('haiku', 'Claude Haiku')], 'local-claude': LOCAL, api: [m('gpt-x', 'House model')] }

const composer = (o: { engines: EngineId[]; engine: EngineChoice; picks?: EngineChoice[]; onEngine?: boolean; devMode?: DevMode }) => mount(
  <Composer draftId="new" ensureChat={async () => CHAT} running={false} onSend={async (_t: string, _a: Attachment[]) => {}} onStop={async () => {}}
    engine={o.engine} onEngine={o.onEngine === false ? undefined : (e) => o.picks?.push(e)} engines={o.engines} models={MODELS} devMode={o.devMode} />,
)
const options = (box: Mounted) => [...box.get('model-list').querySelectorAll('[data-testid="model-option"]')].map((b) => b.getAttribute('data-model'))
const key = (box: Mounted, k: string, more: Record<string, boolean> = {}) => act(async () => {
  const e = new FakeEvent('keydown', { bubbles: true, cancelable: true, key: k })
  Object.assign(e, { metaKey: false, ctrlKey: false, altKey: false, ...more })
  box.get('model-search').dispatchEvent(e as never)
})

describe('the parts', () => {
  test('rail: favourites, then each engine this person may use, with where it runs', async () => {
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'claude-code', model: 'opus' }, picks: [] })
    try {
      await box.click('engine-picker')
      const rail = box.get('engine-rail')
      expect([...rail.querySelectorAll('[role="tab"]')].map((b) => b.getAttribute('data-testid'))).toEqual(['rail-fav', 'rail-claude-code', 'rail-local-claude'])
      expect(box.get('rail-claude-code').getAttribute('aria-label')).toBe("Claude · Runs on the team's server")
      expect(box.get('rail-local-claude').getAttribute('aria-label')).toBe('Local Claude Code · Runs on this computer (Claude Code)')
      expect(box.get('rail-claude-code').getAttribute('aria-selected')).toBe('true')
      expect(box.get('engine-where').textContent).toContain("Runs on the team's server")
      // Local Claude Code's mark has its laptop
      expect(box.get('rail-local-claude').querySelector('[data-testid="local-mark"]')).not.toBeNull()
      await box.click('rail-local-claude')
      expect(options(box)).toEqual(LOCAL.slice(0, MODELS_SHOWN).map((x) => x.id))
      expect(box.get('engine-where').textContent).toContain('Runs on this computer')
    } finally { await box.unmount() }
  })

  test('a model pick keeps the level; the current one is ticked; Show more lists the rest', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: 'claude-opus-5-5', effort: 'max' }, picks })
    try {
      await box.click('engine-picker')
      expect(box.get('model-list').querySelector('[aria-selected="true"]')!.getAttribute('data-model')).toBe('claude-opus-5-5')
      await box.click('model-more')
      expect(options(box)).toHaveLength(LOCAL.length)
      const fable = [...box.get('model-list').querySelectorAll('[data-testid="model-option"]')].find((b) => b.getAttribute('data-model') === 'claude-fable-5-2')!
      await box.click(fable)
      expect(picks).toEqual([{ engine: 'local-claude', model: 'claude-fable-5-2', effort: 'max' }])
      // the panel closes on a pick
      expect(box.find('engine-list')).toBeNull()
    } finally { await box.unmount() }
  })

  test('another engine: the level goes along as the nearest it takes (Max becomes High on the server engine)', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: 'claude-opus-5-5', effort: 'max' }, picks })
    try {
      await box.click('engine-picker')
      await box.click('rail-claude-code')
      await box.click(box.get('model-list').querySelector('[data-testid="model-option"]')!)
      expect(picks).toEqual([{ engine: 'claude-code', model: 'opus', effort: 'thorough' }])
    } finally { await box.unmount() }
  })

  test('search: every word in the name or id; nothing found says so', async () => {
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: null }, picks: [] })
    try {
      await box.click('engine-picker')
      await box.type('model-search', 'opus 4')
      expect(options(box)).toEqual(['claude-opus-4-6'])
      await box.type('model-search', 'sonnet')
      expect(options(box)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5'])
      await box.type('model-search', 'gpt')
      expect(box.find('model-none')).not.toBeNull()
    } finally { await box.unmount() }
  })

  test('in a browser: no ⌘ hints and ⌘1 is left to the browser (its tabs)', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: null }, picks })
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
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: null }, picks })
    try {
      await box.click('engine-picker')
      const kbd = [...box.get('model-list').querySelectorAll('kbd')].map((k) => k.textContent)
      expect(kbd).toHaveLength(4)
      await key(box, '3', { metaKey: true })
      expect(picks.at(-1)).toMatchObject({ engine: 'local-claude', model: 'claude-fable-5-2' })
      // a fifth has no shortcut
      await box.click('engine-picker')
      await key(box, '5', { ctrlKey: true })
      expect(picks).toHaveLength(1)
      await key(box, 'ArrowDown')
      await key(box, 'Enter')
      expect(picks.at(-1)).toMatchObject({ model: 'claude-sonnet-5-5' })
    } finally { delete g.mycelDesktop; await box.unmount() }
  })

  test('a star keeps a model in the favourites tab', async () => {
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'claude-code', model: 'opus' }, picks: [] })
    try {
      await box.click('engine-picker')
      await box.click('rail-fav')
      expect(box.get('model-none').textContent).toContain('Star a model')
      await box.click('rail-local-claude')
      const star = box.get('model-list').querySelectorAll('[data-testid="model-star"]')[1]!
      expect(star.getAttribute('aria-label')).toBe('Add Claude Sonnet 5.5 to favorites')
      await box.click(star)
      await box.click('rail-fav')
      expect(options(box)).toEqual(['claude-sonnet-5-5'])
    } finally { await box.unmount() }
  })
})

describe('reasoning', () => {
  test('the levels the current model takes: all five, fewer for an older model, none for Haiku 4.5', async () => {
    const levels = (box: Mounted) => [...box.get('effort-row').querySelectorAll('[role="option"]')].map((b) => b.getAttribute('data-testid'))
    let box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: 'claude-opus-5-5' }, picks: [] })
    try {
      await box.click('engine-picker')
      expect(levels(box)).toEqual(ALL5.map((e) => `effort-${e}`))
      // nothing chosen: Medium ticked
      expect(box.get('effort-normal').getAttribute('aria-selected')).toBe('true')
    } finally { await box.unmount() }
    box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: 'claude-opus-4-6', effort: 'xhigh' }, picks: [] })
    try {
      await box.click('engine-picker')
      expect(levels(box)).toEqual(['effort-quick', 'effort-normal', 'effort-thorough', 'effort-max'])
      // Extra high stored, the model has none: the nearest (High) is ticked
      expect(box.get('effort-thorough').getAttribute('aria-selected')).toBe('true')
    } finally { await box.unmount() }
    box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: 'claude-haiku-4-5' }, picks: [] })
    try {
      await box.click('engine-picker')
      expect(box.find('effort-none')).not.toBeNull()
    } finally { await box.unmount() }
  })

  test('the server engine: Low, Medium, High; a pick keeps the model; the button names model and level', async () => {
    const picks: EngineChoice[] = []
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'claude-code', model: 'opus', effort: 'thorough' }, picks })
    try {
      expect(box.get('engine-picker').textContent).toContain('Opus · High')
      await box.click('engine-picker')
      expect(box.find('effort-xhigh')).toBeNull()
      await box.click('effort-quick')
      expect(picks).toEqual([{ engine: 'claude-code', model: 'opus', effort: 'quick' }])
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
    expect(levelsFor('local-claude', 'claude-opus-4-6', MODELS, { 'local-claude': [...ALL5] })).toEqual(['quick', 'normal', 'thorough', 'max'])
    expect(levelsFor('local-claude', 'claude-opus-5-5', MODELS, { 'local-claude': [...ALL5] })).toEqual([...ALL5])
    expect(levelsFor('api', 'gpt-x', MODELS, {})).toEqual([])
    expect(listedModels({ tab: 'local-claude', models: MODELS, favorites: [], query: '', more: false, engines: ['local-claude'] })).toHaveLength(MODELS_SHOWN)
    expect(listedModels({ tab: 'fav', models: MODELS, favorites: ['local-claude|claude-opus-5-5', 'codex|gone'], query: '', more: false, engines: ['local-claude'] }).map((x) => x.model.id)).toEqual(['claude-opus-5-5'])
    expect(pickerButtonText({ engine: 'local-claude', model: 'claude-opus-5-5', models: MODELS, level: 'Max', fallback: 'Default AI' })).toBe('Opus 5.5 · Max')
    expect(pickerButtonText({ engine: 'local-claude', model: null, models: MODELS, level: null, fallback: 'Default AI' })).toBe('Local Claude Code')
    expect(pickerButtonText({ engine: undefined, model: undefined, models: MODELS, level: null, fallback: 'Default AI' })).toBe('Default AI')
  })
})

describe('the footer', () => {
  const dev = (mode: DevMode['mode']): DevMode => ({ mode, loaded: true, busy: false, pick: async () => {} })
  test('Local Claude Code: the permission menu in the footer, a mark on the button for Full access', async () => {
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: 'claude-opus-5-5' }, picks: [], devMode: dev('full') })
    try {
      // no separate pill in the box's row
      expect(box.find('dev-mode-picker')).toBeNull()
      expect(box.get('dev-mode-mark').getAttribute('data-mode')).toBe('full')
      await box.click('engine-picker')
      expect(box.get('picker-footer').querySelector('[data-testid="dev-mode-picker"]')!.textContent).toContain('Full access')
    } finally { await box.unmount() }
  })
  test('Ask: no mark; another engine: no Local Claude Code menu', async () => {
    let box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'local-claude', model: null }, picks: [], devMode: dev('ask') })
    try { expect(box.find('dev-mode-mark')).toBeNull() } finally { await box.unmount() }
    box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'claude-code', model: 'opus' }, picks: [], devMode: dev('full') })
    try {
      await box.click('engine-picker')
      expect(box.find('dev-mode-picker')).toBeNull()
    } finally { await box.unmount() }
  })
})

describe('the admin\'s rules', () => {
  test('someone who may not pick: no picker at all', async () => {
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: undefined, model: undefined }, onEngine: false })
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
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'claude-code', model: 'opus' }, picks: [] })
    try {
      await box.click('engine-picker')
      expect(box.get('model-list').textContent).toContain('Smartest')
    } finally { await box.unmount() }
  })
})
