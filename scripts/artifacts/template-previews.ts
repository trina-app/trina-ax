// The template picker's previews (docs/decisions/20261209-artifacts-template-picker.md): one small static PNG per
// built-in slide template, its first layout (the cover) filled with sample words, drawn once through the template
// engine and typst and committed as web/public/artifact-templates/<id>.png. Never per user or per artifact: the picker
// only shows what the template looks like. Run again when a template's cover changes or a template is added:
//   bun scripts/artifacts/template-previews.ts
// A template with no sample here (documents and dashboards: no slide renderer) has no file; the picker then shows
// its kind's icon. tests/unit/artifacts-template-picker.test.ts checks every built-in slide template has its file.
import fs from 'node:fs'
import path from 'node:path'
import { renderAvailable, renderSlidePngs } from '../../server/src/artifacts/engine/raster'
import type { SlidesContent } from '../../server/src/artifacts/model'
import { BUILT_IN_TEMPLATES } from '../../server/src/artifacts/templates'

/** each template's cover in sample words (Korean, the product's first language) */
export const PREVIEW_SAMPLES: Record<string, SlidesContent> = {
  S1: { slides: [{ layout: 'cover', slots: { eyebrow: '2026년 4분기 · 영업본부', title: '4분기 실적과 *내년 계획*', subtitle: '신규 고객 확대와 재계약률 개선', meta: '2026.12.09 · 영업기획팀' } }] },
  S2: { slides: [{ layout: 'cover', slots: { eyebrow: '2027 사업 계획 · 투자 설명', title: '고객 *세 배*로 가는 길', subtitle: '시장, 제품, 숫자로 보는 다음 1년', meta: '2026.12.10 · 전략기획실' } }] },
  S3: { slides: [{ layout: 'cover', slots: { week: '2026년 12월 2주차', title: '모바일 앱 *리뉴얼*', meta: '프로덕트팀 · 주간 보고', overall: 'on-track' } }] },
}
/** 48 ppi: 640 × 360, sharp at the picker's size on a 2× screen */
const PPI = 48
const OUT = path.join(import.meta.dir, '..', '..', 'web', 'public', 'artifact-templates')

if (import.meta.main) {
  if (!renderAvailable()) { console.error('typst is not installed here: install it to draw the previews'); process.exit(1) }
  fs.mkdirSync(OUT, { recursive: true })
  for (const t of BUILT_IN_TEMPLATES) {
    const sample = PREVIEW_SAMPLES[t.id]
    if (!t.engine || !sample) { console.log(`${t.id}: no preview (${t.kind})`); continue }
    const first = t.engine.layout(sample).slides[0]
    if (!first) throw new Error(`${t.id}: the sample has no page`)
    const out = await renderSlidePngs([first], { title: t.name.ko, lang: 'ko', read: () => null, ppi: PPI, background: false })
    const png = out?.full[0]
    if (!png) throw new Error(`${t.id}: typst drew nothing`)
    fs.writeFileSync(path.join(OUT, `${t.id}.png`), png)
    console.log(`${t.id}: ${png.length} bytes`)
  }
}
