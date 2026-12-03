// The step list in people's words (audit 2026-12-02 A7): an engine getting a tool ready (Claude Code's tool search) is
// no step; no line ever shows an MCP tool's id ("select:mcp__team__connect_service"); a web page by its site, the whole
// address in the tooltip; a sub-task and a run of calls count "steps" and "times", not "tool uses" and "calls".
import { afterEach, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Locale, Step } from '@mycel/shared/api'
import { enginePrepTool, localizeStep, plainToolIds, stepLabel, stepPlace } from '@mycel/shared'
import { translate, useLocaleStore } from '../../src/i18n'
import Steps, { subtaskStats } from '../../src/components/chat/Steps'

const at = '2026-12-02T00:00:00.000Z'
const step = (o: Partial<Step> & Pick<Step, 'id' | 'label'>): Step => ({ kind: 'tool', status: 'ok', startedAt: at, endedAt: at, ...o })
const NONE: ReadonlySet<string> = new Set()
const shown = (s: Pick<Step, 'tool' | 'label' | 'kind'>, l: Locale = 'en') => stepPlace(s, localizeStep(s, l).label, l)
const before = useLocaleStore.getInitialState().locale
afterEach(() => Object.assign(useLocaleStore.getInitialState(), { locale: before }))

describe('tools that only get other tools ready', () => {
  test('Claude Code\'s tool search, the MCP wait and listing, the API engine\'s load_tools; not a tool of the work', () => {
    for (const tool of ['ToolSearch', 'WaitForMcpServers', 'ListMcpResourcesTool', 'load_tools']) expect(enginePrepTool(tool)).toBe(true)
    for (const tool of ['WebSearch', 'find_tools', 'connect_service', 'read', undefined]) expect(enginePrepTool(tool)).toBe(false)
  })

  test('a tool search saved in an older answer is not listed; the steps around it are', () => {
    const html = renderToStaticMarkup(<Steps streaming={false} steps={[
      step({ id: 'a', tool: 'ToolSearch', label: 'Tool search · "select:mcp__team__connect_service"' }),
      step({ id: 'b', tool: 'connect_service', label: 'Connect service · Gmail' }),
    ]} />)
    expect(html).not.toContain('Tool search')
    expect(html).not.toContain('mcp__')
    // only a tool search: no list at all
    expect(renderToStaticMarkup(<Steps streaming={false} steps={[step({ id: 'a', tool: 'ToolSearch', label: 'Tool search' })]} />)).toBe('')
  })
})

describe('never an MCP tool id', () => {
  test('a tool without words of its own: its key input with an id in it reads as words', () => {
    const label = stepLabel('ToolSearch', { query: 'select:mcp__team__connect_service' }, 'en', NONE)
    expect(label).not.toContain('mcp__')
    expect(label).toContain('Connect service')
    expect(stepLabel('mcp__claude_ai_Notion__notion-search', { query: 'mcp__claude_ai_Notion__fetch' }, 'en', NONE)).toBe('Notion search · "Fetch"')
  })

  test('a line saved before says it in words too', () => {
    expect(shown({ kind: 'tool', tool: 'some_outside_tool', label: 'Some outside tool · "select:mcp__team__connect_service,mcp__team__gmail_search"' }).label)
      .toBe('Some outside tool · "select:Connect service,Gmail search"')
    expect(plainToolIds('nothing here')).toBe('nothing here')
  })
})

describe('a web page by its site', () => {
  test('the site on the line, the whole address in the tooltip, in every language the line is redrawn in', () => {
    const s = { kind: 'tool' as const, tool: 'web_fetch', label: 'Fetch page · https://help.fathom.video/en/articles/12345-languages?ref=x' }
    expect(shown(s)).toEqual({ label: 'Fetch page · help.fathom.video', path: 'https://help.fathom.video/en/articles/12345-languages?ref=x' })
    expect(shown(s, 'ko').label).toBe('웹 페이지 가져오기 · help.fathom.video')
    // a browser step, and "www." is not part of the site's name
    expect(shown({ kind: 'browser', tool: 'navigate', label: 'Open page · https://www.example.com/a/b' }).label).toMatch(/ · example\.com$/)
  })
})

describe('counts in people words', () => {
  const t = (l: Locale) => (key: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate(l, key, p)
  test('a sub-task counts its steps; a run of the same step counts times', () => {
    for (const l of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) {
      const words = `${subtaskStats({ toolUses: 10 }, t(l))} ${translate(l, 'steps.calls', { n: 12 })}`
      expect(words).not.toMatch(/tool use|도구|ツール|工具|herramienta|alat|call|调用/i)
    }
    expect(subtaskStats({ toolUses: 10, ms: 25_000 }, t('en'))).toBe('10 steps · 25s')
    expect(translate('en', 'steps.calls', { n: 12 })).toBe('12 times')
  })
})
