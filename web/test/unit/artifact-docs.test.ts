// The artifact viewer's helpers (lib/artifactDocs.ts, lib/useChatArtifactDocs.ts; docs/decisions/20261209-artifacts-viewer.md):
// the pager's keys stay inside the pages; a history row says who asked and, only when the server sent it, what; a
// restore row says which version came back; an answer has a card only for its finished artifact_doc steps.
import { describe, expect, test } from 'bun:test'
import type { ArtifactDocVersion, Step } from '@mycel/shared/api'
import { translate, type MessageKey } from '../../src/i18n'
import { historyWhat, pageForKey } from '../../src/lib/artifactDocs'
import { artifactDocSteps } from '../../src/lib/useChatArtifactDocs'

const ko = (k: MessageKey, v?: Record<string, string | number>) => translate('ko', k, v)
const en = (k: MessageKey, v?: Record<string, string | number>) => translate('en', k, v)
const ver = (o: Partial<ArtifactDocVersion>): ArtifactDocVersion => ({ version: 2, askedBy: { id: 'u1', name: '김지민' }, request: null, restoredFrom: null, kept: true, createdAt: '2026-12-09T05:00:00.000Z', ...o })

describe('pager keys', () => {
  test('← → PageUp PageDown Home End move within the pages; other keys are not the pager\'s', () => {
    expect(pageForKey('ArrowRight', 0, 3)).toBe(1)
    expect(pageForKey('ArrowRight', 2, 3)).toBe(2)
    expect(pageForKey('ArrowLeft', 0, 3)).toBe(0)
    expect(pageForKey('PageDown', 1, 3)).toBe(2)
    expect(pageForKey('PageUp', 1, 3)).toBe(0)
    expect(pageForKey('Home', 2, 3)).toBe(0)
    expect(pageForKey('End', 0, 3)).toBe(2)
    expect(pageForKey('a', 0, 3)).toBeNull()
    expect(pageForKey('ArrowRight', 0, 0)).toBeNull()
  })
})

describe('history rows', () => {
  test('who asked and what, only when the server sent the words', () => {
    expect(historyWhat(ver({ request: '표를 차트로' }), ko)).toBe('김지민 · “표를 차트로”')
    // hidden by the history rule (the source chat, a confidential chat): who only
    expect(historyWhat(ver({ request: null }), ko)).toBe('김지민')
    expect(historyWhat(ver({ askedBy: null }), en)).toBe('Someone')
  })
  test('a restore says which version came back', () => {
    expect(historyWhat(ver({ restoredFrom: 2, askedBy: { id: 'u2', name: '박서준' } }), ko)).toMatch(/^박서준 · v2/)
    expect(historyWhat(ver({ restoredFrom: 1 }), en)).toBe('김지민 · back to v1')
  })
})

describe('chat cards', () => {
  const step = (o: Partial<Step>): Step => ({ id: 's', kind: 'tool', label: 'x', status: 'ok', startedAt: '2026-12-09T05:00:00.000Z', endedAt: '2026-12-09T05:00:01.000Z', ...o })
  test('only finished artifact_doc steps count, by either name the engine gives the tool', () => {
    expect(artifactDocSteps([step({ tool: 'artifact_doc' }), step({ tool: 'mcp__team__artifact_doc' }), step({ tool: 'artifact_doc', status: 'running' }), step({ tool: 'artifact' }), step({ tool: 'make_file' })])).toBe(2)
    expect(artifactDocSteps(undefined)).toBe(0)
  })
})
