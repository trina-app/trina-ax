// A project's brand (/projects/:id/brand; decision docs/decisions/20261214-artifacts-project-brand.md; the artifacts
// design §5, Q6): "Use the team brand" (the default) or "Own brand", a client's colours, font, footer and logo for this
// project only. Slides, documents and dashboards saved in the project's folder, and their downloads, are drawn with it.
// The own brand is edited with Admin › Brand's form and live preview (components/brand/BrandForm.tsx), saving to the
// project's routes. Its members read it; the project's creator, the owner and admins change it (`canEdit`). Anyone
// else gets the server's 404, shown as the page's load error.
import clsx from 'clsx'
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { brandTokens, type BrandKitFields } from '@mycel/shared'
import type { Project, ProjectBrandResponse } from '@mycel/shared/api'
import { api, API, errorText } from '../lib/api'
import { useLocale, useT } from '../i18n'
import { toast } from '../store/ui'
import { confirmDialog } from '../components/ui'
import { BrandForm, type BrandFormOps } from '../components/brand/BrandForm'
import { BrandPreview } from '../components/brand/BrandPreview'
import { Loadable, useLoad } from './admin/common'

const fieldsOf = (k: ProjectBrandResponse['kit']): BrandKitFields => ({
  name: k.name, logo: k.logo, primary: k.primary, secondary: k.secondary, font: k.font, footer: k.footer,
  pageNumbers: k.pageNumbers, confidential: k.confidential, theme: k.theme,
})

export default function ProjectBrand() {
  const t = useT()
  const { projectId = '' } = useParams()
  const state = useLoad(() => api.call(API.getProjectBrand, { params: { id: projectId } }), [projectId])
  const [project, setProject] = useState<Project | null>(null)
  useEffect(() => {
    let live = true
    api.call(API.getProject, { params: { id: projectId } }).then((p) => live && setProject(p), () => {})
    return () => { live = false }
  }, [projectId])
  return (
    <div className="flex h-full flex-col overflow-y-auto" data-testid="project-brand">
      <div className="mx-auto w-full max-w-[1080px] px-4 pt-6 pb-4 sm:px-6 sm:pt-8">
        <nav aria-label={t('files.breadcrumb')} className="mb-3 flex min-w-0 items-center gap-1.5 text-sm text-muted">
          <Link to="/projects" className="shrink-0 hover:text-ink">{t('projects.title')}</Link>
          <span className="text-faint" aria-hidden>/</span>
          <Link to={`/projects/${encodeURIComponent(projectId)}`} className="min-w-0 truncate hover:text-ink" data-testid="project-brand-back">{project?.name ?? '…'}</Link>
          <span className="text-faint" aria-hidden>/</span>
          <span aria-current="page" className="shrink-0 text-ink">{t('projectBrand.title')}</span>
        </nav>
        <h1 className="text-title font-semibold">{t('projectBrand.title')}</h1>
        <p className="mt-1 text-meta text-muted">{t('projectBrand.intro')}</p>
      </div>
      <div className="mx-auto w-full max-w-[1080px] px-4 sm:px-6">
        <Loadable state={state} lines={8}>
          {(d) => <ProjectBrandBody id={projectId} data={d} onData={(x) => state.setData(x)} reload={state.reload} />}
        </Loadable>
      </div>
    </div>
  )
}

function ProjectBrandBody({ id, data, onData, reload }: { id: string; data: ProjectBrandResponse; onData: (d: ProjectBrandResponse) => void; reload: () => Promise<void> }) {
  const t = useT()
  const locale = useLocale()
  const [mode, setMode] = useState<'team' | 'own'>(data.own ? 'own' : 'team')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setMode(data.own ? 'own' : 'team') }, [data.own])
  const ops = useMemo<BrandFormOps>(() => ({
    save: (draft, version) => api.call(API.putProjectBrand, { params: { id }, body: { ...draft, own: true, version } }),
    upload: (file) => api.call(API.putProjectBrandLogo, { params: { id }, query: { type: file.type }, body: file }),
    discard: async () => { await api.call(API.deleteProjectBrandLogo, { params: { id } }) },
    logoSrc: (source, v) => `/api/projects/${encodeURIComponent(id)}/brand/logo?source=${source}&v=${v}`,
  }), [id])

  // "Use the team brand" while an own kit is saved: it goes (asked first), with its logo
  const useTeam = async () => {
    if (!data.own) { setMode('team'); return }
    const ok = await confirmDialog({ title: t('projectBrand.useTeam'), body: t('projectBrand.backConfirm'), confirm: t('projectBrand.useTeam'), danger: true })
    if (!ok) return
    setBusy(true)
    try {
      onData(await api.call(API.putProjectBrand, { params: { id }, body: { own: false, version: data.kit.version } }))
      setMode('team')
      toast({ level: 'success', text: t('common.saved') })
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally { setBusy(false) }
  }

  const option = (value: 'team' | 'own', title: string, desc: string, onPick: () => void) => (
    <label
      className={clsx(
        'flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors',
        mode === value ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover',
        (!data.canEdit || busy) && 'cursor-default opacity-80',
      )}
      data-testid={`project-brand-${value}`}
    >
      <input type="radio" name="project-brand" className="mt-1 accent-[var(--color-accent)]" checked={mode === value} disabled={!data.canEdit || busy} onChange={onPick} />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="mt-0.5 block text-meta text-muted">{desc}</span>
      </span>
    </label>
  )

  const teamPreview = data.team
    ? <BrandPreview tokens={brandTokens(fieldsOf(data.team.kit))} kit={fieldsOf(data.team.kit)} logoUrl={data.team.kit.logoUrl} />
    : <p className="rounded-xl border border-line bg-subtle px-3.5 py-3 text-meta text-muted" data-testid="project-brand-no-team">{t('projectBrand.noTeam')}</p>

  return (
    <div>
      <fieldset className="mb-6">
        <legend className="sr-only">{t('projectBrand.choice')}</legend>
        <div className="flex flex-col gap-2 sm:flex-row">
          {option('team', t('projectBrand.useTeam'), t('projectBrand.useTeam.desc'), () => void useTeam())}
          {option('own', t('projectBrand.own'), t('projectBrand.own.desc'), () => setMode('own'))}
        </div>
        {!data.canEdit && <p className="mt-2 text-meta text-faint" data-testid="project-brand-read-only">{t('projectBrand.readOnly')}</p>}
      </fieldset>
      {mode === 'team' ? (
        <div className="max-w-md pb-12" data-testid="project-brand-team-preview">
          <h2 className="mb-2 text-meta font-medium text-muted">{t('brand.preview')}</h2>
          {teamPreview}
        </div>
      ) : data.canEdit ? (
        <BrandForm data={data} onSaved={(next) => onData(next as ProjectBrandResponse)} reload={reload} ops={ops} startNote={t('projectBrand.startNote')} />
      ) : (
        <div className="max-w-md pb-12" data-testid="project-brand-own-preview">
          <h2 className="mb-2 text-meta font-medium text-muted">{t('brand.preview')}</h2>
          <BrandPreview tokens={brandTokens(fieldsOf(data.kit))} kit={fieldsOf(data.kit)} logoUrl={data.kit.logoUrl} />
        </div>
      )}
    </div>
  )
}
