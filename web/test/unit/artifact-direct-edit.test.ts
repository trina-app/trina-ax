// Direct text editing's helpers (lib/artifactDocs.ts; docs/decisions/20261214-artifacts-direct-edit.md): a Save sends only
// the changed fields; a one-line field keeps no line break; a problem has words in the person's language; the stale copy
// names each changed field; the history line says "직접 수정".
import { describe, expect, test } from 'bun:test'
import type { ArtifactDocTextBlock, ArtifactDocVersion } from '@mycel/shared/api'
import { translate, type MessageKey } from '../../src/i18n'
import { changedFields, changedText, fieldLabel, fieldValues, historyWhat, oneLine, problemText } from '../../src/lib/artifactDocs'

const ko = (k: MessageKey, v?: Record<string, string | number>) => translate('ko', k, v)
const en = (k: MessageKey, v?: Record<string, string | number>) => translate('en', k, v)
const blocks: ArtifactDocTextBlock[] = [
  { index: 0, t: 'heading', level: 2, fields: [{ path: 'blocks[0].text', role: 'heading', value: '요약', max: 120, multiline: false }] },
  { index: 1, t: 'chart', fields: [] },
  { index: 2, t: 'table', columns: 2, fields: [{ path: 'blocks[2].columns[0]', role: 'column', value: '지역', max: 60, multiline: false }, { path: 'blocks[2].columns[1]', role: 'column', value: '매출', max: 60, multiline: false }, { path: 'blocks[2].rows[0][1]', role: 'cell', value: '42.5', max: 200, multiline: false }] },
]

describe('direct text editing', () => {
  test('a Save sends only what changed', () => {
    const read = fieldValues(blocks)
    expect(read['blocks[2].rows[0][1]']).toBe('42.5')
    expect(changedFields(read, { ...read })).toEqual([])
    expect(changedFields(read, { ...read, 'blocks[0].text': '개요', 'blocks[9].text': 'not a field' })).toEqual([{ path: 'blocks[0].text', value: '개요' }])
  })
  test('a one-line field turns line breaks into spaces', () => {
    expect(oneLine('a\nb\r\nc\rd')).toBe('a b c d')
  })
  test('problems in the person\'s words', () => {
    expect(problemText({ path: 'x', code: 'too_long', max: 120, message: '' }, ko)).toBe('120자까지 쓸 수 있어요')
    expect(problemText({ path: 'x', code: 'fit', message: '' }, en)).toContain('fit its place')
    expect(problemText({ path: 'x', code: 'control', message: '' }, en)).toContain('control characters')
    expect(problemText({ path: 'x', code: 'empty', message: '' }, ko)).toBe('비어 있으면 저장할 수 없어요')
    expect(problemText({ path: 'x', code: 'other', message: 'something' }, en)).toBe("This can't be saved as it is")
  })
  test('field names: heading level, table row and column from 1', () => {
    expect(fieldLabel(blocks[0]!.fields[0]!, blocks[0]!, ko)).toBe('2단계 제목')
    expect(fieldLabel(blocks[2]!.fields[2]!, blocks[2]!, en)).toBe('Table row 1, column 2')
    expect(fieldLabel(blocks[2]!.fields[1]!, blocks[2]!, en)).toBe('Table header, column 2')
  })
  test('the stale copy: each changed field with its name, in document order', () => {
    const read = fieldValues(blocks)
    const text = changedText(blocks, read, { ...read, 'blocks[2].rows[0][1]': '43', 'blocks[0].text': '개요' }, en)
    expect(text).toBe('Level 2 heading:\n개요\n\nTable row 1, column 2:\n43')
  })
  test('the history line of a direct edit', () => {
    const v: ArtifactDocVersion = { version: 3, askedBy: { id: 'u', name: '김지민' }, request: null, restoredFrom: null, direct: true, kept: true, createdAt: '2026-12-14T00:00:00.000Z' }
    expect(historyWhat(v, ko)).toBe('직접 수정 · 김지민')
    expect(historyWhat({ ...v, direct: false }, ko)).toBe('김지민')
  })
})
