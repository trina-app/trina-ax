// "Suggest to team" under a skill the AI kept on its own (docs/decisions/20261229-team-skill-offer.md): an open offer
// shows one line, the button and a close on the asker's own answer; sent, dismissed, undone, a deleted skill or someone
// else's answer show nothing.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Step } from '@mycel/shared/api'
import Steps, { StepMemoryOwn } from '../../src/components/chat/Steps'
import { teamOfferOpen } from '../../src/components/chat/StepTeamOffer'
import { en } from '../../src/i18n/en'
import { ko } from '../../src/i18n/ko'

const path = 'users/alice/skills/invoice-check/SKILL.md'
const step = (o: Partial<Step>): Step => ({ id: 's1', kind: 'tool', tool: 'write', label: 'Saved skill: invoice check', status: 'ok', startedAt: '2026-12-29T01:00:00.000Z', endedAt: '2026-12-29T01:00:01.000Z', ...o })
const offered = (teamOffer: 'open' | 'sent' | 'dismissed', o: Partial<Step> = {}) => step({ skill: { name: 'invoice check', path, change: 'saved', teamOffer }, ...o })

describe('the team offer under a skill step', () => {
  test('open: one line, the button and a close', () => {
    const html = renderToStaticMarkup(<Steps streaming={false} steps={[offered('open')]} />)
    expect(html).toContain('data-testid="skill-team-offer"')
    expect(html).toContain('data-testid="skill-team-offer-send"')
    expect(html).toContain('data-testid="skill-team-offer-close"')
    expect(html).toContain(en['skill.teamOffer'])
    expect(html).toContain(en['skill.teamOfferLine'])
  })
  test('sent, dismissed, undone, a delete, someone else\'s answer: nothing', () => {
    for (const s of [offered('sent'), offered('dismissed'), offered('open', { undone: true })]) {
      expect(renderToStaticMarkup(<Steps streaming={false} steps={[s]} />)).not.toContain('skill-team-offer')
    }
    expect(teamOfferOpen(step({ skill: { name: 'x', path, change: 'deleted', teamOffer: 'open' } }))).toBe(false)
    expect(renderToStaticMarkup(<StepMemoryOwn.Provider value={false}><Steps streaming={false} steps={[offered('open')]} /></StepMemoryOwn.Provider>)).not.toContain('skill-team-offer')
  })
  test('plain words: no path, no "/" command', () => {
    for (const d of [en, ko]) for (const k of ['skill.teamOffer', 'skill.teamOfferLine'] as const) expect(d[k]).not.toMatch(/\/|SKILL|\.md/)
    expect(ko['skill.teamOffer']).toBe('팀에 제안')
  })
})
