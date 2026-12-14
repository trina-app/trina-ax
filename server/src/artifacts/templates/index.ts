// The built-in artifact templates (docs/design/artifacts.md §3.3, §11): S1 보고·발표 and S3 주간 보고 (artifacts PR 4),
// D1 보고서 and B1 KPI 대시보드 (artifacts PR 10), then S2 KPI·데이터, D2 제안서, D3 회의록, D4 SOP·업무 매뉴얼 and B2
// 프로젝트 트래커 (artifacts PR 12). Registered once when the tools are (tools/index.ts → artifacts/tool.ts registerArtifactDoc), which
// is what turns the artifact_doc tool and the app map's artifacts line on.
import { artifactTemplate, registerArtifactTemplate, unregisterArtifactTemplate } from '../catalogue'
import type { ArtifactTemplate } from '../model'
import { B1 } from './b1'
import { B2 } from './b2'
import { D1 } from './d1'
import { D2, D3, D4 } from './docs'
import { PAGE_TEMPLATE } from '../page'
import { S1 } from './s1'
import { S2 } from './s2'
import { S3 } from './s3'

/** `page`: free-form artifacts (artifacts/page.ts, PR 13), offered with the templates */
export const BUILT_IN_TEMPLATES: readonly ArtifactTemplate[] = [S1, S2, S3, D1, D2, D3, D4, B1, B2, PAGE_TEMPLATE]

/** Register the built-in templates (again: nothing; a process registers them once). */
export function registerBuiltInTemplates(): void {
  for (const t of BUILT_IN_TEMPLATES) if (!artifactTemplate(t.id)) registerArtifactTemplate(t)
}
/** Tests only: an empty catalogue again. */
export function dropBuiltInTemplates(): void {
  for (const t of BUILT_IN_TEMPLATES) unregisterArtifactTemplate(t.id)
}
