// An answer's card for an artifact made from a template (a Drive file; docs/design/artifacts.md §10.1; decision
// docs/decisions/20261209-artifacts-viewer.md): the kind's icon, the title, "슬라이드 · v3 · 내 파일 › 아티팩트" (the folder
// it is in, in the person's words; the answer's "파일 N개 저장" leaves out a file that has its card: FileSummary) and Open,
// which goes to the full-screen viewer /a/<id>. The same look as the chat's page cards (Messages.tsx ArtifactCards).
// No picture of the first page yet: the server's thumbnails come with the Drive grid's artifact cards.
import { ArrowUpRight, FileText, LayoutDashboard, Presentation, CodeXml } from 'lucide-react'
import { Link } from 'react-router-dom'
import { artifactDocUrl, type ArtifactDocCard, type ArtifactDocKind } from '@mycel/shared/api'
import { KIND_LABEL } from '../../lib/artifactDocs'
import { useT } from '../../i18n'
import { useFolderWords } from '../../lib/folderLabels'

const ICON: Record<ArtifactDocKind, typeof Presentation> = { slides: Presentation, document: FileText, dashboard: LayoutDashboard, page: CodeXml }

export function ArtifactDocCards({ docs }: { docs: ArtifactDocCard[] }) {
  const t = useT()
  const words = useFolderWords()
  if (!docs.length) return null
  return (
    <>
      {docs.map((d) => {
        const Icon = ICON[d.kind]
        return (
          <Link
            key={d.id}
            to={artifactDocUrl(d.id)}
            data-testid="artifact-doc-card"
            className="group flex max-w-md items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-left shadow-sm transition-colors duration-150 hover:bg-hover"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text"><Icon size={18} aria-hidden /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{d.title}</span>
              <span className="block truncate text-xs text-muted" data-testid="artifact-doc-card-line">{t(KIND_LABEL[d.kind])} · v{d.version} · {d.path && d.path.includes('/') ? words.path(d.path.slice(0, d.path.lastIndexOf('/')), ' › ') : t('artifactDoc.savedInDrive')}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent-text">{t('artifactDoc.open')}<ArrowUpRight size={14} aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" /></span>
          </Link>
        )
      })}
    </>
  )
}
