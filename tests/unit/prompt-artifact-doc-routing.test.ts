// A deck, document or dashboard asked for without a file type is a template artifact where artifact_doc is offered
// (docs/decisions/20261214-artifact-doc-routing.md). QA 2026-12-14: "buatkan laporan mingguan singkat untuk tim
// marketing" became a plain Word file from make_file. The rule is only in the prompt where artifact_doc is offered.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ARTIFACT_DOC_INTRO_DECK_LINE, ARTIFACT_DOC_ROUTING_RULE, FREEFORM_DRIVE_RULE, turnPromptSections, type PromptInput } from '../../server/src/chat/prompt'
import { loadPrincipal } from '../../server/src/policy/access'
import { makeCApp, type CApp } from '../lib/c-app'

let app: CApp

beforeAll(async () => {
  app = await makeCApp('prompt-artifact-doc-routing')
})
afterAll(() => app?.close())

function rules(tools: string[]): string {
  const user = loadPrincipal(app.ctx.db, 'alice')!
  const input = { user, groupNames: [], locale: 'en', timeZone: 'UTC', memories: [], project: null, tools } as unknown as PromptInput
  return turnPromptSections(app.ctx.files, input).find((x) => x.id === 'rules')!.text
}

describe('artifact_doc routing rule', () => {
  test('says what goes to artifact_doc and what stays make_file, in a short English line', () => {
    expect(ARTIFACT_DOC_ROUTING_RULE).toContain('without naming a file type or an app is an artifact: make it with artifact_doc')
    expect(ARTIFACT_DOC_ROUTING_RULE).toContain('not with make_file')
    expect(ARTIFACT_DOC_ROUTING_RULE).toContain('team\'s own templates')
    for (const named of ['Word', '.docx', 'PowerPoint', '.pptx', 'Excel', '.xlsx', 'PDF', 'CSV']) expect(ARTIFACT_DOC_ROUTING_RULE).toContain(named)
    expect(ARTIFACT_DOC_ROUTING_RULE).toContain('unless they ask for a dashboard')
    expect(ARTIFACT_DOC_ROUTING_RULE.length).toBeLessThanOrEqual(900)
    expect(ARTIFACT_DOC_ROUTING_RULE).not.toMatch(/[ㄱ-힝]/) // no Hangul: the prompt is language-neutral English
  })

  test('is in the prompt only where artifact_doc is offered', () => {
    const on = rules(['artifact_doc', 'make_file'])
    expect(on).toContain(ARTIFACT_DOC_ROUTING_RULE)
    expect(on).toContain(FREEFORM_DRIVE_RULE)
    expect(on).not.toContain(ARTIFACT_DOC_INTRO_DECK_LINE)
    const off = rules(['make_file'])
    expect(off).not.toContain(ARTIFACT_DOC_ROUTING_RULE)
    expect(off).not.toContain('artifact_doc')
    expect(rules([])).not.toContain(ARTIFACT_DOC_ROUTING_RULE)
  })

  test('a company introduction deck keeps intro_deck where that is offered', () => {
    expect(rules(['artifact_doc', 'intro_deck', 'make_file'])).toContain(`${ARTIFACT_DOC_ROUTING_RULE} ${ARTIFACT_DOC_INTRO_DECK_LINE}`)
  })
})
