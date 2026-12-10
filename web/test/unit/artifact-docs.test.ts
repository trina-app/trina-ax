// The artifact viewer's helpers (lib/artifactDocs.ts, lib/useChatArtifactDocs.ts; docs/decisions/20261209-artifacts-viewer.md):
// the pager's keys stay inside the pages; a history row says who asked and, only when the server sent it, what; a
// restore row says which version came back; an answer has a card only for its finished artifact_doc steps.
import { describe, expect, test } from 'bun:test'
import type { ArtifactDocVersion, Step } from '@mycel/shared/api'
import { translate, type MessageKey } from '../../src/i18n'
import { exportErrorKey, exportFileName, exportItems, historyWhat, pageForKey } from '../../src/lib/artifactDocs'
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

describe('Download ▾ (docs/decisions/20261209-artifacts-export.md)', () => {
  test('the lines are the offered formats, PowerPoint first, Word last', () => {
    expect(exportItems(['pdf', 'pptx'])).toEqual(['pptx', 'pdf'])
    expect(exportItems(['docx', 'pdf'])).toEqual(['pdf', 'docx'])
    expect(exportItems([])).toEqual([])
  })

  test("the file takes the server's name, never a path or a direction character", () => {
    expect(exportFileName(`attachment; filename="_ v2.pptx"; filename*=UTF-8''${encodeURIComponent('주간 보고 v2.pptx')}`, 'x.pptx')).toBe('주간 보고 v2.pptx')
    expect(exportFileName('attachment; filename="report v1.pdf"', 'x.pdf')).toBe('report v1.pdf')
    expect(exportFileName(`attachment; filename*=UTF-8''${encodeURIComponent('../../a\u202Eexe.pdf')}`, 'x.pdf')).toBe('aexe.pdf')
    expect(exportFileName(`attachment; filename*=UTF-8''..`, 'x.pdf')).toBe('x.pdf')
    expect(exportFileName(null, '보고 v3.pptx')).toBe('보고 v3.pptx')
    expect(exportFileName(`attachment; filename*=UTF-8''%E0%A4%A`, 'x.pdf')).toBe('x.pdf')
  })

  test('a failure says why in every language: busy, too many, or could not make it', () => {
    expect(exportErrorKey('unavailable', 'busy')).toBe('artifactDoc.exportBusy')
    expect(exportErrorKey('not_found', 'version_gone')).toBe('artifactDoc.versionGone')
    expect(exportErrorKey('not_found', undefined)).toBe('artifactDoc.exportFailed')
    expect(exportErrorKey('rate_limited', undefined)).toBe('artifactDoc.exportLimit')
    expect(exportErrorKey('unavailable', 'export_failed')).toBe('artifactDoc.exportFailed')
    expect(exportErrorKey(undefined, undefined)).toBe('artifactDoc.exportFailed')
    for (const k of ['artifactDoc.exportBusy', 'artifactDoc.exportLimit', 'artifactDoc.exportFailed'] as const) {
      expect(ko(k, { format: 'PDF' })).not.toBe(en(k, { format: 'PDF' }))
    }
    expect(ko('artifactDoc.exportFailed', { format: 'PDF' })).toContain('PDF')
    expect(en('artifactDoc.preparing', { format: 'PowerPoint (.pptx)' })).toBe('Preparing PowerPoint (.pptx)…')
  })
})
