// The project page's side row for its brand (pages/Projects.tsx; decision docs/decisions/20261214-artifacts-project-brand.md):
// "Team brand" or "Own brand" with the kit's two colours, and a link to the project's brand page (pages/ProjectBrand.tsx),
// where its members read it and whoever may edit the project changes it.
import { Palette, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { brandTokens } from '@mycel/shared'
import type { ProjectBrandResponse } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { useT } from '../../i18n'

export function ProjectBrandRow({ projectId }: { projectId: string }) {
  const t = useT()
  const [d, setD] = useState<ProjectBrandResponse | null>(null)
  useEffect(() => {
    let live = true
    setD(null)
    api.call(API.getProjectBrand, { params: { id: projectId } }).then((x) => live && setD(x), () => {})
    return () => { live = false }
  }, [projectId])
  // the colours the artifacts are drawn with: the own kit's, else the team's (none saved: no swatches)
  const kit = d ? (d.own ? d.kit : d.team?.kit ?? null) : null
  const c = kit ? brandTokens(kit).colors : null
  return (
    <div data-testid="project-brand-row">
      <Link to={`/projects/${encodeURIComponent(projectId)}/brand`} className="flex min-h-12 items-center gap-2.5 py-3 text-sm">
        <Palette size={16} className="shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 truncate font-medium">{t('projectBrand.title')}</span>
        {d && (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-faint" data-testid="project-brand-row-state" data-own={d.own ? '' : undefined}>
            {c && (
              <span className="flex shrink-0 -space-x-1" aria-hidden>
                <span className="size-3 rounded-full border border-line" style={{ background: c.brand }} />
                <span className="size-3 rounded-full border border-line" style={{ background: c.brand2 }} />
              </span>
            )}
            <span className="truncate">{d.own ? (d.kit.name || t('projectBrand.side.own')) : t('projectBrand.side.team')}</span>
          </span>
        )}
        <ChevronRight size={16} className="ml-auto shrink-0 text-faint" aria-hidden />
      </Link>
    </div>
  )
}
