// A minimal test-only artifact template (artifacts PR 3): production registers none until PR 4 (S1, S3), so the
// artifact_doc tool is not offered there. Tests register this one to drive the tool, the validation and the engine.
// Its layout draws every text slot as plain text on the engine's display list, so the HTML escaping is tested on
// content end to end (engine/html.ts esc).
import type { Page, TextItem } from '../../server/src/artifacts/engine/display'
import { ROLES, fitText } from '../../server/src/artifacts/engine/text'
import { registerArtifactTemplate, unregisterArtifactTemplate, artifactTemplate } from '../../server/src/artifacts/catalogue'
import type { ArtifactTemplate, SlidesContent, DashboardContent } from '../../server/src/artifacts/model'

export const TEST_SLIDES: ArtifactTemplate = {
  id: 'T0', version: 1, kind: 'slides',
  name: { en: 'Test deck', ko: '테스트 덱' },
  use: 'tests only',
  order: { first: ['cover'], last: ['closing'], max: 12 },
  layouts: {
    cover: { slots: { title: { t: 'text', max: 40, role: 'display', w: 1600, lines: 2 }, subtitle: { t: 'text', max: 80, role: 'body', w: 1600, optional: true } } },
    bullets: { slots: { title: { t: 'text', max: 60, role: 'title', w: 1600 }, points: { t: 'bullets', max: 120, items: [1, 6], role: 'body', w: 700, lines: 2 } } },
    kpi: { slots: { title: { t: 'text', max: 40, role: 'title', w: 1600 }, revenue: { t: 'number', unit: '원' }, trend: { t: 'chart', types: ['bar', 'line'], series: [1, 4], points: [2, 12], optional: true }, table: { t: 'table', cols: [2, 8], rows: [1, 8], optional: true } } },
    picture: { slots: { title: { t: 'text', max: 40, role: 'title', w: 1600 }, photo: { t: 'image', from: 'drive' }, state: { t: 'status', values: ['on-track', 'at-risk', 'late', 'done'], optional: true } } },
    closing: { slots: { title: { t: 'text', max: 40, role: 'closing', w: 1600 } } },
  },
  engine: {
    id: 'T0', version: 1, kind: 'slides',
    layout(c) {
      const slides: Page[] = c.slides.map((s, i) => {
        const items: TextItem[] = []
        let y = 120
        for (const [k, v] of Object.entries(s.slots)) {
          if (typeof v !== 'string') continue
          const f = fitText(v, ROLES.body, 1600, 3)
          const lines = f ? f.lines.map((l) => l.map((r) => ({ text: r.text, color: '#111111' }))) : [[{ text: v, color: '#111111' }]]
          items.push({ t: 'text', x: 160, y, w: 1600, size: ROLES.body.size, weight: 400, tracking: 0, lh: 50, align: 'l', lines, role: k })
          y += 60 * lines.length
        }
        return { kind: s.layout, variant: '', ground: '#ffffff', dark: false, label: `slide ${i + 1}`, items, notes: s.notes ? [s.notes] : [] }
      })
      return { slides }
    },
    // what this layout cannot place: speaker notes over 500 characters (a stand-in for a real template's own checks)
    problems: (out) => out.slides.flatMap((s, i) => (s.notes.join('').length > 500 ? [{ path: `slides[${i}].notes`, reason: 'longer than this layout keeps (500 characters)' }] : [])),
  },
}

export const TEST_BOARD: ArtifactTemplate = {
  id: 'TB', version: 1, kind: 'dashboard',
  name: { en: 'Test board', ko: '테스트 보드' },
  use: 'tests only',
  layouts: {
    kpi: { slots: { label: { t: 'text', max: 30, role: 'head', w: 400 }, value: { t: 'number' } } },
    table: { slots: { title: { t: 'text', max: 40 }, data: { t: 'table', cols: [1, 12], rows: [1, 2000] } } },
  },
}
export type { DashboardContent }

export const TEST_DOC: ArtifactTemplate = { id: 'TD', version: 1, kind: 'document', name: { en: 'Test report', ko: '테스트 보고서' }, use: 'tests only', layouts: {} }

/** Register the test templates (once per process: bun runs test files in one process). */
export function useTestTemplates(): void {
  for (const t of [TEST_SLIDES, TEST_BOARD, TEST_DOC]) if (!artifactTemplate(t.id)) registerArtifactTemplate(t)
}
export function dropTestTemplates(): void { for (const t of [TEST_SLIDES, TEST_BOARD, TEST_DOC]) unregisterArtifactTemplate(t.id) }

/** A valid deck in Korean or English. */
export function deck(lang: 'ko' | 'en' = 'ko'): SlidesContent {
  return lang === 'ko'
    ? { slides: [
      { layout: 'cover', slots: { title: '2026년 4분기 영업 보고', subtitle: '영업팀 · 12월 2주차' } },
      { layout: 'bullets', slots: { title: '이번 주 요약', points: ['신규 계약 3건 체결', '서울 지역 매출 증가', '다음 주 부산 박람회 참가'] } },
      { layout: 'kpi', slots: { title: '매출', revenue: { value: 1250000000, label: '분기 매출', delta: '+12%', unit: '원' }, trend: { type: 'bar', labels: ['10월', '11월', '12월'], series: [{ name: '매출', values: [3.8, 4.1, 4.6] }] } } },
      { layout: 'closing', slots: { title: '감사합니다' } },
    ] }
    : { slides: [
      { layout: 'cover', slots: { title: 'Q4 2026 sales review', subtitle: 'Sales team · week 2 of December' } },
      { layout: 'bullets', slots: { title: 'This week', points: ['Three new contracts signed', 'Seoul revenue up', 'Busan trade fair next week'] } },
      { layout: 'closing', slots: { title: 'Thank you' } },
    ] }
}
