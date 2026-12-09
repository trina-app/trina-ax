// A coding chat (docs/decisions/20261209-coding-chat-local-claude.md): where Local Claude Code runs and a folder is
// linked, it is the only Claude in the picker (Claude's own mark, no look-alike), a chat still on the server's Claude
// Code reads as it, the model list is compact (older versions under "Show more"), and a Local Claude Code chat opened
// where it cannot run says where it goes on.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import type { Attachment, EngineId } from '@mycel/shared/api'
import { DESKTOP_BRIDGE_GLOBAL } from '@mycel/shared'
import { translate, useLocaleStore } from '../../src/i18n'
import { useEngines } from '../../src/store/engines'
import Composer, { type EngineChoice } from '../../src/components/chat/Composer'
import { listedModels } from '../../src/components/chat/ModelPicker'
import { chatEngines, codingChoice, useChatFolderLinked, useProjectFolderLinked } from '../../src/lib/localEngine'
import { CHAT } from './fixtures'
import { installDom, mount, removeDom, type Mounted } from './dom-host'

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
  delete g[DESKTOP_BRIDGE_GLOBAL]
  removeDom()
  useLocaleStore.setState({ locale: before })
})
beforeEach(() => {
  try { localStorage.removeItem('modelPicker.favorites') } catch {}
  useEngines.setState({ loaded: true, canChoose: true, effort: { 'claude-code': true, 'local-claude': true }, efforts: { 'claude-code': ['quick', 'normal', 'thorough'], 'local-claude': ['quick', 'normal', 'thorough', 'xhigh', 'max'] }, billing: {}, defaultEffort: null, defaultEngine: 'claude-code' })
})

const m = (id: string, label: string, older?: true) => ({ id, label, ...(older ? { older } : {}) })
// as GET /api/engines sends them (server/src/admin/engine-choice.ts localClaudeModels)
const LOCAL = [m('claude-opus-5-5', 'Claude Opus 5.5'), m('claude-sonnet-5-5', 'Claude Sonnet 5.5'), m('claude-fable-5-2', 'Claude Fable 5.2'), m('claude-haiku-5-5', 'Claude Haiku 5.5'),
  m('claude-opus-5', 'Claude Opus 5', true), m('claude-sonnet-5', 'Claude Sonnet 5', true), m('claude-opus-4-6', 'Claude Opus 4.6', true), m('claude-haiku-4-5', 'Claude Haiku 4.5', true)]
const MODELS: Partial<Record<EngineId, ReturnType<typeof m>[]>> = { 'claude-code': [m('claude-opus-5-5', 'Claude Opus 5.5'), m('sonnet', 'Claude Sonnet')], 'local-claude': LOCAL, codex: [m('gpt-x', 'GPT X')] }
const options = (box: Mounted) => [...box.get('model-list').querySelectorAll('[data-testid="model-option"]')].map((b) => b.getAttribute('data-model'))

describe('the engines and the choice', () => {
  test('a coding chat: Local Claude Code in place of the server\'s Claude Code; Codex stays', () => {
    expect(chatEngines({ pickable: ['claude-code', 'codex'], local: ['local-claude'], localHere: true, coding: true })).toEqual(['local-claude', 'codex'])
    // not a coding chat (no folder linked): both, as before
    expect(chatEngines({ pickable: ['claude-code', 'codex'], local: ['local-claude'], localHere: true, coding: false })).toEqual(['claude-code', 'codex', 'local-claude'])
    // the admin turned Local Claude Code off (none in `local`), or it cannot run here: as today
    expect(chatEngines({ pickable: ['claude-code', 'codex'], local: [], localHere: true, coding: true })).toEqual(['claude-code', 'codex'])
    expect(chatEngines({ pickable: ['claude-code'], local: ['local-claude'], localHere: false, coding: false })).toEqual(['claude-code'])
  })
  test('a chat still on the server\'s Claude Code (or none) reads as Local Claude Code: the model when it has it, else its default; the level stays', () => {
    const codingChoiceOf = (c: EngineChoice) => codingChoice(c, LOCAL)
    expect(codingChoiceOf({ engine: 'claude-code', model: 'claude-opus-5-5', effort: 'thorough' })).toEqual({ engine: 'local-claude', model: 'claude-opus-5-5', effort: 'thorough' })
    expect(codingChoiceOf({ engine: 'claude-code', model: 'sonnet', effort: null })).toEqual({ engine: 'local-claude', model: null, effort: null })
    expect(codingChoiceOf({ engine: undefined, model: undefined })).toEqual({ engine: 'local-claude', model: null })
    // Codex and a Local Claude Code chat as they are
    expect(codingChoiceOf({ engine: 'codex', model: 'gpt-x' })).toEqual({ engine: 'codex', model: 'gpt-x' })
    expect(codingChoiceOf({ engine: 'local-claude', model: 'claude-haiku-4-5' })).toEqual({ engine: 'local-claude', model: 'claude-haiku-4-5' })
  })
  test('the compact list: the current models first, older ones under Show more (a favourite stays)', () => {
    const base = { tab: 'local-claude' as const, models: MODELS, query: '', engines: ['local-claude'] as EngineId[] }
    expect(listedModels({ ...base, favorites: [], more: false }).map((x) => x.model.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-haiku-5-5'])
    expect(listedModels({ ...base, favorites: ['local-claude|claude-opus-4-6'], more: false }).map((x) => x.model.id)).toContain('claude-opus-4-6')
    expect(listedModels({ ...base, favorites: [], more: true })).toHaveLength(LOCAL.length)
    // searching finds an older one too
    expect(listedModels({ ...base, favorites: [], more: false, query: '4.6' }).map((x) => x.model.id)).toEqual(['claude-opus-4-6'])
  })
})

const composer = (o: { engines: EngineId[]; engine: EngineChoice; coding?: boolean; hold?: string }) => mount(
  <Composer draftId="new" ensureChat={async () => CHAT} running={false} onSend={async (_t: string, _a: Attachment[]) => {}} onStop={async () => {}}
    engine={o.engine} onEngine={() => {}} engines={o.engines} models={MODELS} codingChat={o.coding} hold={o.hold} />,
)

describe('the picker in a coding chat', () => {
  test('one Claude, with Claude\'s own mark; the compact list; Show more opens the older ones', async () => {
    const engines = chatEngines({ pickable: ['claude-code', 'codex'], local: ['local-claude'], localHere: true, coding: true })
    const box = await composer({ engines, engine: codingChoice({ engine: 'claude-code', model: 'claude-opus-5-5', effort: 'normal' }, LOCAL), coding: true })
    try {
      expect(box.get('engine-picker').getAttribute('data-engine')).toBe('local-claude')
      expect(box.get('engine-picker').querySelector('[data-testid="local-mark"]')).toBeNull()
      await box.click('engine-picker')
      const tabs = [...box.get('engine-rail').querySelectorAll('[role="tab"]')].map((b) => b.getAttribute('data-testid'))
      expect(tabs).toEqual(['rail-fav', 'rail-local-claude', 'rail-codex'])
      expect(box.get('rail-local-claude').querySelector('[data-testid="local-mark"]')).toBeNull()
      expect(options(box)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-haiku-5-5'])
      // Medium (the chat's level) is the one ticked
      expect(box.get('effort-normal').getAttribute('aria-selected')).toBe('true')
      await box.click('model-more')
      expect(options(box)).toHaveLength(LOCAL.length)
    } finally { await box.unmount() }
  })
  test('elsewhere (no coding chat): the laptop badge stays, so the two Claude marks differ', async () => {
    const box = await composer({ engines: ['claude-code', 'local-claude'], engine: { engine: 'claude-code', model: 'claude-opus-5-5' } })
    try {
      await box.click('engine-picker')
      expect(box.get('rail-local-claude').querySelector('[data-testid="local-mark"]')).not.toBeNull()
    } finally { await box.unmount() }
  })
})

describe('a Local Claude Code chat where it cannot run', () => {
  test('the box says where it goes on, in every locale, and sends nothing', async () => {
    for (const l of ['en', 'ko', 'ja', 'id', 'es', 'zh'] as const) {
      const text = translate(l, 'devAgent.elsewhere')
      expect(text).toContain('Local Claude Code')
      expect(text.length).toBeGreaterThan(30)
    }
    const box = await composer({ engines: ['claude-code'], engine: { engine: 'local-claude', model: 'claude-opus-5-5' }, hold: translate('en', 'devAgent.elsewhere') })
    try {
      expect(box.get('composer-hold').textContent).toContain('desktop app on the computer that has its folder')
    } finally { await box.unmount() }
  })
})

describe('what the desktop app says', () => {
  type Chip = { name: string | null; dot: boolean; running: number; canLink: boolean; linked?: boolean; chat?: string }
  let chipCb: ((c: Chip) => void) | null = null
  const install = (o: { chip: Chip; linked?: (id: string) => boolean }) => {
    g[DESKTOP_BRIDGE_GLOBAL] = { bridgeVersion: 1, terminalChat: { version: 1, chip: async () => o.chip, onChip: (cb: (c: Chip) => void) => { chipCb = cb; return () => { chipCb = null } }, ...(o.linked ? { projectLinked: async (id: string) => o.linked!(id) } : {}) } }
  }
  function Probe({ projectId }: { projectId: string | null }) {
    const chat = useChatFolderLinked(true, 'c1')
    const project = useProjectFolderLinked(projectId, true)
    const [, bump] = useState(0)
    return <p data-testid="probe" onClick={() => bump((n) => n + 1)}>{`${chat}:${project}`}</p>
  }
  test('the chip names a folder: a coding chat; a project with a folder: a new chat starts on Local Claude Code', async () => {
    install({ chip: { name: null, dot: false, running: 0, canLink: true }, linked: (id) => id === 'p1' })
    const box = await mount(<Probe projectId="p1" />)
    try {
      await act(async () => {})
      expect(box.get('probe').textContent).toBe('false:true')
      await act(async () => { chipCb?.({ name: 'app', dot: false, running: 0, canLink: true }) })
      expect(box.get('probe').textContent).toBe('true:true')
    } finally { await box.unmount() }
  })
  test('another chat\'s chip, or a folder that is gone: not a coding chat (review of #1286)', async () => {
    install({ chip: { name: 'app', dot: false, running: 0, canLink: true, linked: true, chat: 'c0' } })
    const box = await mount(<Probe projectId={null} />)
    try {
      await act(async () => {})
      expect(box.get('probe').textContent).toBe('false:false')
      await act(async () => { chipCb?.({ name: 'app', dot: true, running: 0, canLink: true, linked: false, chat: 'c1' }) })
      expect(box.get('probe').textContent).toBe('false:false')
      await act(async () => { chipCb?.({ name: 'app', dot: false, running: 0, canLink: true, linked: true, chat: 'c1' }) })
      expect(box.get('probe').textContent).toBe('true:false')
    } finally { await box.unmount() }
  })
  test('an older app without projectLinked, or no desktop app: no', async () => {
    install({ chip: { name: 'app', dot: false, running: 0, canLink: true } })
    let box = await mount(<Probe projectId="p1" />)
    try { await act(async () => {}); expect(box.get('probe').textContent).toBe('true:false') } finally { await box.unmount() }
    delete g[DESKTOP_BRIDGE_GLOBAL]
    box = await mount(<Probe projectId="p1" />)
    try { await act(async () => {}); expect(box.get('probe').textContent).toBe('false:false') } finally { await box.unmount() }
  })
})
