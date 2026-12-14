// Admin › Brand › Templates (artifacts phase 2; decision docs/decisions/20261214-artifacts-team-templates.md): the team's
// own templates, saved from artifacts with "템플릿으로 저장". Drafts (a member's proposal) come first with Publish;
// every row can be renamed, hidden or shown (a hidden one leaves the AI's list and the chat's template picker), or
// deleted. Each row's 미리보기 draws its sample with its built-in template before anyone publishes it
// (components/artifacts/TeamTemplatePreview.tsx). Artifacts made from a template keep working whatever happens to it here. A sample picture not everyone could
// open was kept as a placeholder: the row says how many.
import clsx from 'clsx'
import { EyeOff, FileText, LayoutDashboard, LayoutTemplate, Presentation } from 'lucide-react'
import { useState } from 'react'
import { TEAM_TEMPLATE_DESC_MAX, TEAM_TEMPLATE_NAME_MAX, type AdminTeamTemplate, type ArtifactDocKind } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { KIND_LABEL } from '../../lib/artifactDocs'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { Badge, Button, confirmDialog, EmptyState, Field, inputCls, Modal } from '../../components/ui'
import { Loadable, useLoad } from './common'
import { TeamTemplatePreview } from '../../components/artifacts/TeamTemplatePreview'

const ICON: Record<Exclude<ArtifactDocKind, 'page'>, typeof Presentation> = { slides: Presentation, document: FileText, dashboard: LayoutDashboard }

export default function BrandTemplates() {
  const t = useT()
  const state = useLoad(() => api.call(API.listAdminTeamTemplates), [])
  return (
    <div className="space-y-4" data-testid="brand-templates">
      <p className="text-meta text-muted">{t('teamTemplates.admin.intro')}</p>
      <Loadable state={state} lines={4}>
        {(d) => d.items.length
          ? <List items={d.items} onChanged={(x) => state.setData({ items: d.items.map((i) => (i.id === x.id ? x : i)) })} onGone={(id) => state.setData({ items: d.items.filter((i) => i.id !== id) })} />
          : <div className="rounded-xl border border-line bg-surface" data-testid="brand-templates-empty"><EmptyState icon={<LayoutTemplate size={28} aria-hidden />} title={t('teamTemplates.admin.empty')}>{t('teamTemplates.admin.emptyHint')}</EmptyState></div>}
      </Loadable>
    </div>
  )
}

function List({ items, onChanged, onGone }: { items: AdminTeamTemplate[]; onChanged: (x: AdminTeamTemplate) => void; onGone: (id: string) => void }) {
  const t = useT()
  const locale = useLocale()
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState<AdminTeamTemplate | null>(null)
  const [previewing, setPreviewing] = useState<AdminTeamTemplate | null>(null)
  const run = async (id: string, what: () => Promise<void>) => {
    setBusy(id)
    try { await what() } catch (e) { toast({ level: 'error', text: errorText(e, locale, t('error.network')) }) } finally { setBusy(null) }
  }
  const publish = (x: AdminTeamTemplate) => run(x.id, async () => {
    onChanged(await api.call(API.publishAdminTeamTemplate, { params: { id: x.id }, body: {} }))
    setPreviewing(null)
    toast({ level: 'success', text: t('teamTemplates.admin.published', { name: x.name }) })
  })
  const toggle = (x: AdminTeamTemplate) => run(x.id, async () => { onChanged(await api.call(API.patchAdminTeamTemplate, { params: { id: x.id }, body: { hidden: !x.hidden } })) })
  const remove = async (x: AdminTeamTemplate) => {
    const ok = await confirmDialog({ title: t('teamTemplates.admin.deleteTitle', { name: x.name }), body: t('teamTemplates.admin.deleteBody'), confirm: t('teamTemplates.admin.delete'), danger: true })
    if (!ok) return
    await run(x.id, async () => { await api.call(API.deleteAdminTeamTemplate, { params: { id: x.id } }); onGone(x.id) })
  }
  const drafts = items.filter((x) => x.status === 'draft').length
  return (
    <>
      {drafts > 0 && <p className="text-meta font-medium text-ink" data-testid="brand-templates-drafts">{t('teamTemplates.admin.draftsWaiting', { count: drafts })}</p>}
      <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-surface" data-testid="brand-templates-list">
        {items.map((x) => {
          const Icon = ICON[x.kind]
          return (
            <li key={x.id} className={clsx('flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3', x.status === 'draft' && 'bg-accent-soft/40')} data-testid="brand-template-row" data-status={x.status}>
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-subtle text-muted"><Icon size={18} aria-hidden /></span>
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium" data-testid="brand-template-name">{x.name}</span>
                  {x.status === 'draft' && <Badge tone="accent">{t('teamTemplates.admin.draft')}</Badge>}
                  {x.hidden && <Badge><EyeOff size={11} aria-hidden />{t('teamTemplates.admin.hidden')}</Badge>}
                </p>
                <p className="truncate text-xs text-muted">
                  {[t(KIND_LABEL[x.kind]), x.base.name ?? x.base.id, `v${x.version}`, x.createdBy ? t('teamTemplates.admin.by', { name: x.createdBy.name }) : null].filter(Boolean).join(' · ')}
                </p>
                {x.description && <p className="mt-0.5 line-clamp-2 text-xs text-faint">{x.description}</p>}
                {x.placeholders > 0 && <p className="mt-0.5 text-xs text-warn">{t('teamTemplates.admin.placeholders', { count: x.placeholders })}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <Button size="sm" disabled={busy !== null} onClick={() => setPreviewing(x)} data-testid="brand-template-preview">{t('teamTemplates.admin.preview')}</Button>
                {x.status === 'draft' && <Button size="sm" variant="primary" busy={busy === x.id} disabled={busy !== null} onClick={() => void publish(x)} data-testid="brand-template-publish">{t('teamTemplates.admin.publish')}</Button>}
                <Button size="sm" disabled={busy !== null} onClick={() => setEditing(x)} data-testid="brand-template-rename">{t('teamTemplates.admin.rename')}</Button>
                {x.status === 'published' && <Button size="sm" disabled={busy !== null} onClick={() => void toggle(x)} data-testid="brand-template-hide">{x.hidden ? t('teamTemplates.admin.show') : t('teamTemplates.admin.hide')}</Button>}
                <Button size="sm" variant="ghost" className="text-danger" disabled={busy !== null} onClick={() => void remove(x)} data-testid="brand-template-delete">{t('teamTemplates.admin.delete')}</Button>
              </div>
            </li>
          )
        })}
      </ul>
      {previewing && <TeamTemplatePreview item={previewing} busy={busy === previewing.id} onPublish={() => void publish(previewing)} onClose={() => setPreviewing(null)} />}
      {editing && <Rename item={editing} onClose={() => setEditing(null)} onSaved={(x) => { onChanged(x); setEditing(null) }} />}
    </>
  )
}

function Rename({ item, onClose, onSaved }: { item: AdminTeamTemplate; onClose: () => void; onSaved: (x: AdminTeamTemplate) => void }) {
  const t = useT()
  const locale = useLocale()
  const [name, setName] = useState(item.name)
  const [description, setDescription] = useState(item.description)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError(null)
    try { onSaved(await api.call(API.patchAdminTeamTemplate, { params: { id: item.id }, body: { name: name.trim(), description: description.trim() } })) } catch (e) { setError(errorText(e, locale, t('error.network'))) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={t('teamTemplates.admin.rename')} width={460} footer={
      <>
        {error && <p role="alert" className="mr-auto text-meta text-danger">{error}</p>}
        <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
        <Button variant="primary" busy={busy} disabled={!name.trim()} onClick={() => void save()} data-testid="brand-template-rename-save">{t('common.save')}</Button>
      </>
    }>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label={t('teamTemplates.name')}><input className={inputCls} value={name} maxLength={TEAM_TEMPLATE_NAME_MAX} onChange={(e) => setName(e.target.value.replace(/[\r\n\t]/g, ' '))} autoFocus data-testid="brand-template-rename-name" /></Field>
        <Field label={t('teamTemplates.description')} hint={t('teamTemplates.description.hint')}><textarea className={`${inputCls} h-auto min-h-[4.5rem] py-2`} rows={2} value={description} maxLength={TEAM_TEMPLATE_DESC_MAX} onChange={(e) => setDescription(e.target.value)} /></Field>
        <p className="text-xs text-faint">{t('teamTemplates.admin.renameNote')}</p>
      </form>
    </Modal>
  )
}
