// The built-in artifact templates (docs/design/artifacts.md §3.3, §11): S1 보고·발표 and S3 주간 보고 (artifacts PR 4);
// D1 and B1 follow. Registered once when the tools are (tools/index.ts → artifacts/tool.ts registerArtifactDoc), which
// is what turns the artifact_doc tool and the app map's artifacts line on.
import { artifactTemplate, registerArtifactTemplate, unregisterArtifactTemplate } from '../catalogue'
import type { ArtifactTemplate } from '../model'
import { PAGE_TEMPLATE } from '../page'
import { S1 } from './s1'
import { S3 } from './s3'

/** `page`: free-form artifacts (artifacts/page.ts, PR 13), offered with the templates */
export const BUILT_IN_TEMPLATES: readonly ArtifactTemplate[] = [S1, S3, PAGE_TEMPLATE]

/** Register the built-in templates (again: nothing; a process registers them once). */
export function registerBuiltInTemplates(): void {
  for (const t of BUILT_IN_TEMPLATES) if (!artifactTemplate(t.id)) registerArtifactTemplate(t)
}
/** Tests only: an empty catalogue again. */
export function dropBuiltInTemplates(): void {
  for (const t of BUILT_IN_TEMPLATES) unregisterArtifactTemplate(t.id)
}
