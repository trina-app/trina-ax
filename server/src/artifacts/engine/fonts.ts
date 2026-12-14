// The fonts the engine draws with (docs/decisions/20261209-artifacts-template-engine.md): the static Pretendard TTFs
// that the PDF (typst), the slide pictures (raster.ts) and the PowerPoint file's embedded fonts (pptx.ts EMBED_FONTS)
// use. Moved here from the intro deck's files.ts unchanged.
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../../app-config'
import { bundledFontDir } from '../../config'
import { PRETENDARD_FILES } from './pptx'

/** The folder of the static Pretendard TTFs: the server bundle's fonts/ (next to Noto Sans CJK), else the repository's. */
export function pretendardDir(): string | null {
  for (const d of [bundledFontDir(), path.join(REPO_ROOT, 'resources', 'fonts', 'pretendard')]) {
    if (d && Object.values(PRETENDARD_FILES).every((f) => fs.existsSync(path.join(d, f)))) return d
  }
  return null
}
