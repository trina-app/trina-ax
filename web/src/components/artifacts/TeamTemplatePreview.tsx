// Admin › Brand › Templates' preview (review of #1487: an admin never publishes blind): a team template's newest sample
// drawn by its built-in template on the server (GET /api/admin/artifact-templates/:id/preview: static pages, its
// pictures looked at again), run in the sandbox frame as the viewer runs an artifact's pages, with the pages turned by
// the buttons. When the admin can open the artifact it was saved from, a link to it; a draft can be published here.
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { artifactDocUrl, type AdminTeamTemplate, type AdminTeamTemplatePreview } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { wrapHtml } from '../../lib/artifacts'
import { useFrameFiles } from '../../lib/useFrameFiles'
import { useLocale, useT } from '../../i18n'
import SandboxFrame from '../SandboxFrame'
import { Button, IconButton, Modal, PreviewLoading, buttonClass } from '../ui'

export function TeamTemplatePreview({ item, busy, onPublish, onClose }: { item: AdminTeamTemplate; busy: boolean; onPublish: () => void; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [data, setData] = useState<AdminTeamTemplatePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [at, setAt] = useState(0)
  useEffect(() => {
    let live = true
    api.call(API.previewAdminTeamTemplate, { params: { id: item.id } }).then((p) => { if (live) setData(p) }, (e) => { if (live) setError(errorText(e, locale, t('error.network'))) })
    return () => { live = false }
  }, [item.id, item.version, locale, t])
  const count = data?.pages.length ?? 0
  const page = data?.pages[Math.min(at, Math.max(0, count - 1))]
  return (
    <Modal
      open
      onClose={onClose}
      size="catalog"
      title={t('teamTemplates.preview.title', { name: item.name })}
      footer={
        <>
          {data?.sourceDocId && (
            <Link to={artifactDocUrl(data.sourceDocId)} className={`${buttonClass({ variant: 'ghost' })} mr-auto`} data-testid="template-preview-source">
              <ExternalLink size={15} aria-hidden />{t('teamTemplates.preview.source')}
            </Link>
          )}
          <Button onClick={onClose}>{t('common.close')}</Button>
          {item.status === 'draft' && <Button variant="primary" busy={busy} onClick={onPublish} data-testid="template-preview-publish">{t('teamTemplates.admin.publish')}</Button>}
        </>
      }
    >
      <div className="space-y-3" data-testid="template-preview">
        <p className="text-xs text-muted">{t('teamTemplates.preview.note')}</p>
        {/* the 16:9 page as large as the dialog's height allows, so the pager below stays in sight without scrolling (the
            dialog is at most min(window - 4rem, 40rem) high, ui.tsx MODAL_LIST_MAX_H; its title, note, pager, buttons and
            padding take about 16rem of it) */}
        <div className="relative mx-auto aspect-video w-full overflow-hidden rounded-lg border border-line bg-subtle" style={{ maxWidth: 'calc((min(var(--app-h, 100dvh) - 4rem, 40rem) - 16rem) * 16 / 9)' }} data-testid="template-preview-page">
          {error ? <p role="alert" className="flex h-full items-center justify-center p-6 text-sm text-danger">{error}</p>
            : !data ? <PreviewLoading label={t('artifactDoc.loading')} />
            : !page ? <p className="flex h-full items-center justify-center p-6 text-sm text-muted">{t('artifactDoc.noPreview')}</p>
            : <Frame key={`${item.id}:${data.version}:${at}`} html={page.html} title={`${item.name} · ${page.label}`} />}
        </div>
        {count > 1 && (
          <div className="flex items-center justify-center gap-3" data-testid="template-preview-pager">
            <IconButton label={t('artifactDoc.prevPage')} disabled={at <= 0} onClick={() => setAt(at - 1)}><ChevronLeft size={18} aria-hidden /></IconButton>
            <span className="min-w-16 text-center text-sm tabular-nums text-muted" aria-live="polite">{at + 1} / {count}</span>
            <IconButton label={t('artifactDoc.nextPage')} disabled={at >= count - 1} onClick={() => setAt(at + 1)} data-testid="template-preview-next"><ChevronRight size={18} aria-hidden /></IconButton>
          </div>
        )}
      </div>
    </Modal>
  )
}

/** one page in the sandbox frame, its team pictures inlined with the admin's own rights (as the viewer's PageFrame) */
function Frame({ html, title }: { html: string; title: string }) {
  const t = useT()
  const files = useFrameFiles(html, { folder: '', scripts: false })
  const doc = useMemo(() => (files ? wrapHtml(files.html, location.origin) : null), [files])
  if (!doc) return <PreviewLoading label={t('artifactDoc.loading')} />
  return <SandboxFrame html={doc} title={title} className="block h-full w-full border-0 bg-white" />
}
