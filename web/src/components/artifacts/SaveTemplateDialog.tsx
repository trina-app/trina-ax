// "템플릿으로 저장" (artifacts phase 2; decision docs/decisions/20261214-artifacts-team-templates.md): the viewer's dialog
// that saves an artifact as a team template. The layouts it uses are kept, in their order, and its content becomes the
// sample the AI replaces. A member's save is a proposal (a draft the owner or an admin publishes in Admin › Brand ›
// Templates); an owner's or admin's is published at once, or replaces one of the team's templates of the same base
// (a new version: artifacts made before keep theirs). The dialog says the sample is shown to the whole team, and that
// a picture not everyone can open becomes a placeholder.
import { Info, LayoutTemplate } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TEAM_TEMPLATE_DESC_MAX, TEAM_TEMPLATE_NAME_MAX, type ArtifactDocMeta, type TeamTemplate } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../../lib/api'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { Button, Field, inputCls, Modal } from '../ui'

export function SaveTemplateDialog({ meta, onClose, returnTo }: { meta: ArtifactDocMeta; onClose: () => void; returnTo?: HTMLElement | null }) {
  const t = useT()
  const locale = useLocale()
  const publish = meta.saveAsTemplate === 'publish'
  const [name, setName] = useState(meta.title.slice(0, TEAM_TEMPLATE_NAME_MAX))
  const [description, setDescription] = useState('')
  const [replace, setReplace] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // an owner or admin may replace one of the team's published templates drawn by the same built-in template
  const [same, setSame] = useState<TeamTemplate[]>([])
  const baseId = meta.template.id.startsWith('team:') ? null : meta.template.id
  useEffect(() => {
    if (!publish) return
    let live = true
    api.call(API.listTeamTemplates).then((r) => {
      if (!live) return
      const mine = meta.template.id.startsWith('team:') ? r.items.find((x) => x.id === meta.template.id)?.base.id ?? null : baseId
      setSame(r.items.filter((x) => x.base.id === mine && x.kind === meta.kind))
    }).catch(() => {})
    return () => { live = false }
  }, [publish, meta.template.id, meta.kind, baseId])

  const pickReplace = (id: string) => {
    setReplace(id)
    const x = same.find((s) => s.id === id)
    if (x) { setName(x.name); setDescription(x.description) }
  }

  const submit = async () => {
    if (busy || !name.trim()) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.call(API.saveArtifactDocTemplate, { params: { id: meta.id }, body: { name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}), ...(replace ? { replace } : {}) } })
      const done = r.template.status === 'draft' ? t('teamTemplates.save.proposed') : replace ? t('teamTemplates.save.replaced', { version: r.template.version }) : t('teamTemplates.save.published')
      toast({ level: 'success', text: r.template.placeholders ? `${done} ${t('teamTemplates.save.placeholders', { count: r.template.placeholders })}` : done, ms: 8000 })
      onClose()
    } catch (e) {
      const reason = isApiError(e) ? e.body.params?.reason : undefined
      setError(reason === 'too_many' ? t('teamTemplates.save.tooMany') : reason === 'outside' ? t('artifactDoc.outside') : errorText(e, locale, t('error.network')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      returnTo={returnTo}
      title={<span className="flex items-center gap-2"><LayoutTemplate size={18} className="text-accent-text" aria-hidden />{t('teamTemplates.save.title')}</span>}
      width={500}
      footer={
        <>
          {error && <p role="alert" className="mr-auto text-meta text-danger" data-testid="save-template-error">{error}</p>}
          <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant="primary" busy={busy} disabled={!name.trim()} onClick={() => void submit()} data-testid="save-template-submit">
            {publish ? (replace ? t('teamTemplates.save.replace') : t('teamTemplates.save.publish')) : t('teamTemplates.save.propose')}
          </Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit() }} data-testid="save-template-dialog">
        <p className="text-sm text-muted">{t('teamTemplates.save.intro')}</p>
        {publish && same.length > 0 && (
          <Field label={t('teamTemplates.save.target')}>
            <select className={inputCls} value={replace} onChange={(e) => pickReplace(e.target.value)} data-testid="save-template-replace">
              <option value="">{t('teamTemplates.save.asNew')}</option>
              {same.map((x) => <option key={x.id} value={x.id}>{t('teamTemplates.save.replaceOne', { name: x.name, version: x.version })}</option>)}
            </select>
          </Field>
        )}
        <Field label={t('teamTemplates.name')}>
          <input className={inputCls} value={name} maxLength={TEAM_TEMPLATE_NAME_MAX} onChange={(e) => setName(e.target.value.replace(/[\r\n\t]/g, ' '))} autoFocus data-testid="save-template-name" />
        </Field>
        <Field label={t('teamTemplates.description')} hint={t('teamTemplates.description.hint')}>
          <textarea className={`${inputCls} h-auto min-h-[4.5rem] py-2`} rows={2} value={description} maxLength={TEAM_TEMPLATE_DESC_MAX} onChange={(e) => setDescription(e.target.value)} data-testid="save-template-description" />
        </Field>
        <div className="flex gap-2 rounded-lg border-l-2 border-accent bg-subtle px-3 py-2.5 text-xs text-muted" data-testid="save-template-note">
          <Info size={14} className="mt-px shrink-0 text-accent-text" aria-hidden />
          <div className="space-y-1">
            <p>{t('teamTemplates.save.teamSees')}</p>
            <p>{t('teamTemplates.save.pictures')}</p>
            {!publish && <p className="font-medium text-ink">{t('teamTemplates.save.draftNote')}</p>}
          </div>
        </div>
      </form>
    </Modal>
  )
}
