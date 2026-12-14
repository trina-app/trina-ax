// Admin › Brand (docs/decisions/20261209-artifacts-brand-kit.md; the artifacts design §5 and §10.6): the team's brand
// kit, one per team: the logo, the main and second colour, the font, the theme and the footer. Every slide, document
// and dashboard the AI makes, and the files people download, are drawn with it. Before the first save the server fills
// it from the company profile and the team logo, and the page says so; the admin checks it and presses Save.
// The second tab, Templates, lists the team's own templates saved from artifacts (BrandTemplates.tsx).
//
// Grouped setting cards (the calmer chrome's rhythm: 14px rows, 13px muted lines, the control on the right) beside a
// live preview of a cover slide, a numbers slide and a document's first page, drawn from the same tokens the outputs use
// (shared/src/brand-tokens.ts brandTokens), recomputed as the admin edits. On a phone the preview follows the cards.
import clsx from 'clsx'
import { AlertTriangle, Check, Upload } from 'lucide-react'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  BRAND_FONTS, BRAND_LOGO_MAX_BYTES, BRAND_LOGO_TYPES, BRAND_THEMES, brandTokens, brandWarnings, contrast, HEX_RE,
  type BrandFont, type BrandKitFields, type BrandLook, type BrandTheme, type BrandWarning,
} from '@mycel/shared'
import type { AdminBrandResponse } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { checkIconFile } from '../../lib/team-icon'
import { useLocale, useT, type MessageKey } from '../../i18n'
import { toast } from '../../store/ui'
import { Badge, Button, inputCls, Spinner, Switch, TabPanel, Tabs, useMediaQuery } from '../../components/ui'
import { PhonePickSheet, useDevicePick } from '../../components/DevicePick'
import { AdminPageHeader, Card, Loadable, SettingRow, useLoad } from './common'
import { BrandPreview } from '../../components/brand/BrandPreview'

const BrandTemplates = lazy(() => import('./BrandTemplates'))

const FONT_LABEL: Record<BrandFont, MessageKey> = { 'pretendard': 'brand.font.pretendard', 'noto-serif-kr': 'brand.font.notoSerif', 'malgun-gothic': 'brand.font.malgun' }
const THEME_LABEL: Record<BrandTheme, MessageKey> = { auto: 'brand.theme.auto', paper: 'brand.theme.paper', ink: 'brand.theme.ink', brand: 'brand.theme.brand' }

const fieldsOf = (k: AdminBrandResponse['kit']): BrandKitFields => ({
  name: k.name, logo: k.logo, primary: k.primary, secondary: k.secondary, font: k.font, footer: k.footer,
  pageNumbers: k.pageNumbers, confidential: k.confidential, theme: k.theme,
})
const same = (a: BrandKitFields, b: BrandKitFields) => JSON.stringify(a) === JSON.stringify(b)

/** Two tabs (`?tab=templates`): the brand kit, and the team's own templates (BrandTemplates.tsx, artifacts phase 2) */
export default function Brand() {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const panels = useId()
  const tab = params.get('tab') === 'templates' ? 'templates' : 'kit'
  return (
    <div data-testid="admin-brand">
      <AdminPageHeader
        title={t('admin.brand')}
        desc={tab === 'templates' ? t('teamTemplates.admin.desc') : t('brand.intro')}
        testId="brand-header"
        controls={
          <Tabs
            segmented
            value={tab}
            onChange={(v) => setParams(v === 'templates' ? { tab: 'templates' } : {}, { replace: true })}
            panels={panels}
            items={[{ id: 'kit', label: t('brand.tab.kit') }, { id: 'templates', label: t('brand.tab.templates') }]}
            label={t('admin.brand')}
          />
        }
      />
      <TabPanel base={panels} value={tab}>
        {tab === 'templates' ? <Suspense fallback={<Spinner />}><BrandTemplates /></Suspense> : <BrandKitTab />}
      </TabPanel>
    </div>
  )
}

function BrandKitTab() {
  const state = useLoad(() => api.call(API.adminBrand), [])
  return (
    <Loadable state={state} lines={8}>
      {(d) => <BrandForm data={d} onSaved={(next) => state.setData(next)} reload={state.reload} />}
    </Loadable>
  )
}

export function BrandForm({ data, onSaved, reload }: { data: AdminBrandResponse; onSaved: (d: AdminBrandResponse) => void; reload: () => Promise<void> }) {
  const t = useT()
  const locale = useLocale()
  const saved = useMemo(() => fieldsOf(data.kit), [data.kit])
  const [draft, setDraft] = useState<BrandKitFields>(saved)
  const [logos, setLogos] = useState(data.logos)
  const [busy, setBusy] = useState<null | 'save' | 'upload' | 'remove'>(null)
  const [error, setError] = useState<string | null>(null)
  // a new answer from the server (a save, a reload) is the form's new start
  useEffect(() => { setDraft(fieldsOf(data.kit)); setLogos(data.logos) }, [data])
  const set = <K extends keyof BrandKitFields>(k: K, v: BrandKitFields[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const tokens = useMemo(() => brandTokens(draft), [draft])
  const warnings = useMemo(() => brandWarnings(draft), [draft])
  // an upload waits on the server until Save (it reaches members only then): it makes the form unsaved too
  const dirty = !same(draft, saved) || !data.saved || (draft.logo === 'upload' && !!logos.pending)
  const warn = (code: BrandWarning['code']) => warnings.find((w) => w.code === code)

  const save = async () => {
    setError(null)
    setBusy('save')
    try {
      const next = await api.call(API.putAdminBrand, { body: { ...draft, version: data.kit.version } })
      onSaved(next)
      toast({ level: 'success', text: t('common.saved') })
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(null)
    }
  }

  const input = useRef<HTMLInputElement>(null)
  const upload = async (file: File) => {
    setError(null)
    if (file.type !== 'image/svg+xml') {
      const ok = await checkIconFile(file)
      // a wide wordmark may be lower than the team logo's 32 px: the server decides that one
      if (!ok.ok && ok.problem !== 'too_small') return setError(t(`teamIcon.problem.${ok.problem}`))
    } else if (file.size > BRAND_LOGO_MAX_BYTES) return setError(t('teamIcon.problem.too_big'))
    setBusy('upload')
    try {
      const info = await api.call(API.putAdminBrandLogo, { query: { type: file.type }, body: file })
      setLogos((l) => ({ ...l, pending: info.version }))
      set('logo', 'upload')
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(null)
    }
  }
  // the form's choice: a pending upload is discarded at once, the saved one goes when the kit is saved without it
  const removeUpload = async () => {
    setError(null)
    setBusy('remove')
    try {
      if (logos.pending) await api.call(API.deleteAdminBrandLogo)
      setLogos((l) => ({ ...l, pending: null }))
      if (draft.logo === 'upload') set('logo', null)
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(null)
    }
  }
  // a phone: the upload button opens our sheet's device rows (components/DevicePick.tsx), never iOS's raw menu
  const phone = useMediaQuery('(max-width: 767.98px)')
  const device = useDevicePick({ onFiles: (f) => { if (f[0]) void upload(f[0]) }, accept: BRAND_LOGO_TYPES.join(','), camera: false, testIds: 'brand-logo', off: busy !== null })
  const [sheet, setSheet] = useState(0)
  const logoUrl = draft.logo === 'team-icon' && logos.teamIcon ? `/api/brand/logo?source=team-icon&v=${logos.teamIcon}`
    : draft.logo === 'upload' && logos.pending ? `/api/brand/logo?source=pending&v=${logos.pending}`
    : draft.logo === 'upload' && logos.upload ? `/api/brand/logo?source=upload&v=${logos.upload}` : null
  // Cancel: the form as saved, and an upload not saved yet is discarded on the server
  const cancel = async () => {
    setError(null)
    if (logos.pending) { try { await api.call(API.deleteAdminBrandLogo) } catch { /* the reload below shows what is there */ } }
    setDraft(saved)
    void reload()
  }

  const ratio = Math.round(contrast(draft.primary, tokens.colors.paper) * 10) / 10
  const primaryWarn = warn('primary_contrast')
  const themeName = (look: BrandLook) => t(THEME_LABEL[look])

  return (
    <div className="pb-24">
      {!data.saved && (
        <p className="mb-5 flex items-start gap-2 rounded-r-xl border-l-2 border-accent bg-subtle px-3.5 py-2.5 text-meta text-muted" data-testid="brand-prefilled">
          {t('brand.prefilled')}
        </p>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <Card title={t('brand.group.identity')} testId="brand-card-identity">
            <SettingRow
              divided heading title={t('brand.logo')} desc={t('brand.logo.desc')} testId="brand-logo-row"
              control={(
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-subtle" data-testid="brand-logo-thumb">
                      {logoUrl ? <img src={logoUrl} alt="" className="size-full object-contain" /> : <span className="text-nano text-faint" aria-hidden>—</span>}
                    </span>
                    <select aria-label={t('brand.logo.choice')} className={clsx(inputCls, 'min-w-0 flex-1')} value={draft.logo ?? ''} onChange={(e) => set('logo', (e.target.value || null) as BrandKitFields['logo'])} data-testid="brand-logo-source">
                      <option value="team-icon" disabled={!logos.teamIcon}>{t('brand.logo.teamIcon')}</option>
                      <option value="upload" disabled={!logos.upload && !logos.pending}>{t('brand.logo.uploaded')}</option>
                      <option value="">{t('brand.logo.none')}</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => (phone ? setSheet((n) => n + 1) : input.current?.click())} busy={busy === 'upload'} disabled={busy !== null} data-testid="brand-logo-upload">
                      <Upload size={14} aria-hidden /> {t('brand.logo.upload')}
                    </Button>
                    {(logos.upload || logos.pending) && draft.logo === 'upload' && (
                      <Button size="sm" variant="ghost" onClick={() => void removeUpload()} busy={busy === 'remove'} disabled={busy !== null} data-testid="brand-logo-remove">
                        {t('brand.logo.remove')}
                      </Button>
                    )}
                  </div>
                  {phone
                    ? <PhonePickSheet pick={device} heading={t('brand.logo')} request={sheet} focusBack={() => document.querySelector<HTMLElement>('[data-testid="brand-logo-upload"]')?.focus()} testId="brand-logo-sheet" />
                    : <input ref={input} type="file" hidden accept={BRAND_LOGO_TYPES.join(',')} data-testid="brand-logo-input"
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />}
                </div>
              )}
            />
            <SettingRow
              divided id="brand-name" title={t('brand.name')} desc={t('brand.name.desc')}
              control={<input id="brand-name" aria-describedby="brand-name-desc" className={inputCls} maxLength={60} value={draft.name} onChange={(e) => set('name', e.target.value)} data-testid="brand-name" />}
            />
          </Card>

          <Card title={t('brand.group.colors')} testId="brand-card-colors">
            <SettingRow
              divided id="brand-primary" title={t('brand.primary')} desc={t('brand.primary.desc')}
              below={(
                <>
                  {data.profileColors.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="brand-profile-colors">
                      <span className="text-meta text-faint">{t('brand.fromProfile')}</span>
                      {data.profileColors.map((c) => (
                        <button key={c} type="button" title={c} aria-label={c} aria-pressed={draft.primary === c} onClick={() => set('primary', c)}
                          className={clsx('size-5 rounded-full border border-line ring-offset-2 ring-offset-surface', draft.primary === c && 'ring-2 ring-accent')} style={{ background: c }} />
                      ))}
                    </div>
                  )}
                  {primaryWarn && <Warn testId="brand-warn-primary">{t('brand.warn.primary_contrast', { ratio: primaryWarn.ratio ?? 0, used: primaryWarn.used ?? '' })}</Warn>}
                </>
              )}
              control={(
                <div className="flex flex-col items-stretch gap-1.5">
                  <ColorField id="brand-primary" name={t('brand.primary')} value={draft.primary} onChange={(v) => set('primary', v)} testId="brand-primary" />
                  <span className={clsx('inline-flex items-center gap-1 self-end text-meta tabular-nums', primaryWarn ? 'text-warn' : 'text-muted')} data-testid="brand-contrast">
                    {primaryWarn ? <AlertTriangle size={13} aria-hidden /> : <Check size={13} aria-hidden />} {t('brand.contrast', { ratio })}
                  </span>
                </div>
              )}
            />
            <SettingRow
              divided id="brand-secondary" title={t('brand.secondary')} desc={t('brand.secondary.desc')}
              below={(
                <>
                  {warn('secondary_close') && <Warn testId="brand-warn-secondary-close">{t('brand.warn.secondary_close')}</Warn>}
                  {warn('secondary_contrast') && <Warn testId="brand-warn-secondary">{t('brand.warn.secondary_contrast', { ratio: warn('secondary_contrast')!.ratio ?? 0, used: warn('secondary_contrast')!.used ?? '' })}</Warn>}
                </>
              )}
              control={(
                <div className="flex items-center gap-2">
                  <ColorField id="brand-secondary" name={t('brand.secondary')} value={draft.secondary} placeholder={t('brand.secondary.auto')} shown={tokens.colors.brand2} onChange={(v) => set('secondary', v)} testId="brand-secondary" />
                  {draft.secondary && <Button size="sm" variant="ghost" onClick={() => set('secondary', null)} aria-label={t('brand.secondary.clear')} data-testid="brand-secondary-clear">{t('brand.secondary.auto')}</Button>}
                </div>
              )}
            />
          </Card>

          <Card title={t('brand.group.type')} testId="brand-card-type">
            <SettingRow
              divided id="brand-font" title={t('brand.font')} desc={t('brand.font.desc')}
              below={warn('font_not_embedded') && <Warn testId="brand-warn-font">{t('brand.warn.font_not_embedded')}</Warn>}
              control={(
                <select id="brand-font" aria-describedby="brand-font-desc" className={inputCls} value={draft.font} onChange={(e) => set('font', e.target.value as BrandFont)} data-testid="brand-font">
                  {BRAND_FONTS.map((f) => <option key={f} value={f}>{t(FONT_LABEL[f])}</option>)}
                </select>
              )}
            />
            <SettingRow
              divided id="brand-theme" title={t('brand.theme')} desc={t('brand.theme.desc')}
              below={(
                <>
                  {draft.theme === 'auto' && <p className="mt-1 text-meta text-faint" data-testid="brand-theme-auto">{t('brand.theme.autoIs', { theme: themeName(tokens.look) })}</p>}
                  {warn('brand_look_unfit') && <Warn testId="brand-warn-theme">{t('brand.warn.brand_look_unfit', { theme: themeName(tokens.look) })}</Warn>}
                </>
              )}
              control={(
                <select id="brand-theme" aria-describedby="brand-theme-desc" className={inputCls} value={draft.theme} onChange={(e) => set('theme', e.target.value as BrandTheme)} data-testid="brand-theme">
                  {BRAND_THEMES.map((x) => <option key={x} value={x}>{t(THEME_LABEL[x])}</option>)}
                </select>
              )}
            />
          </Card>

          <Card title={t('brand.group.footer')} testId="brand-card-footer">
            <SettingRow
              divided id="brand-footer" title={t('brand.footer')} desc={t('brand.footer.desc')}
              control={<input id="brand-footer" aria-describedby="brand-footer-desc" className={inputCls} maxLength={80} value={draft.footer} onChange={(e) => set('footer', e.target.value.replace(/[\r\n\t]/g, ' '))} data-testid="brand-footer" />}
            />
            <SettingRow
              divided inline id="brand-page-numbers" title={t('brand.pageNumbers')} desc={t('brand.pageNumbers.desc')}
              control={<Switch id="brand-page-numbers" external label={t('brand.pageNumbers')} describedBy="brand-page-numbers-desc" checked={draft.pageNumbers} onChange={(v) => set('pageNumbers', v)} testId="brand-page-numbers" />}
            />
            <SettingRow
              divided inline id="brand-confidential" title={t('brand.confidential')} desc={t('brand.confidential.desc', { mark: t('brand.confidential.mark') })}
              control={<Switch id="brand-confidential" external label={t('brand.confidential')} describedBy="brand-confidential-desc" checked={draft.confidential} onChange={(v) => set('confidential', v)} testId="brand-confidential" />}
            />
          </Card>
        </div>

        <aside className="lg:sticky lg:top-20" data-testid="brand-preview">
          <h2 className="mb-2 text-meta font-medium text-muted">{t('brand.preview')}</h2>
          <p className="sr-only">{t('brand.preview.label')}</p>
          <BrandPreview tokens={tokens} kit={draft} logoUrl={logoUrl} />
        </aside>
      </div>

      {/* the form's buttons stay at the bottom of the area while it scrolls */}
      <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6" data-testid="brand-actions">
        {error && <p role="alert" className="mr-auto text-meta text-danger" data-testid="brand-error">{error}</p>}
        {!data.saved && !error && <span className="mr-auto"><Badge tone="warn">{t('brand.notSaved')}</Badge></span>}
        <Button onClick={() => void cancel()} disabled={busy !== null || (data.saved && !dirty)} data-testid="brand-cancel">{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => void save()} busy={busy === 'save'} disabled={busy !== null || !dirty} data-testid="brand-save">{t('common.save')}</Button>
      </div>
    </div>
  )
}

function Warn({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <p className="mt-2 flex items-start gap-1.5 text-meta text-warn" data-testid={testId}>
      <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden /> <span>{children}</span>
    </p>
  )
}

/** A colour as a swatch (the system's picker) and its #rrggbb, typed or picked. A typed value is taken once it is a
 * whole colour; until then the field says how to write it. `value` null: none (the second colour's Automatic, `shown`). */
function ColorField({ id, name, value, onChange, placeholder, shown, testId }: { id: string; name: string; value: string | null; onChange: (v: string) => void; placeholder?: string; shown?: string; testId: string }) {
  const t = useT()
  const [text, setText] = useState(value ?? '')
  useEffect(() => { setText(value ?? '') }, [value])
  const bad = text !== '' && !HEX_RE.test(text.toLowerCase())
  return (
    <div className="flex items-center gap-2">
      <label className="relative size-9 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-line" style={{ background: value ?? shown ?? 'transparent' }}>
        <span className="sr-only">{t('brand.color.pick', { name })}</span>
        <input type="color" className="absolute inset-0 size-full cursor-pointer opacity-0" value={value ?? shown ?? '#000000'} onChange={(e) => onChange(e.target.value.toLowerCase())} data-testid={`${testId}-swatch`} />
      </label>
      <input
        id={id} aria-describedby={`${id}-desc`} aria-label={t('brand.color.field', { name })} aria-invalid={bad || undefined}
        className={clsx(inputCls, 'w-28 font-mono tabular-nums', bad && 'border-danger')} value={text} placeholder={placeholder} spellCheck={false} maxLength={7}
        onChange={(e) => {
          const v = e.target.value.trim()
          setText(v)
          if (HEX_RE.test(v.toLowerCase())) onChange(v.toLowerCase())
        }}
        title={bad ? t('brand.color.invalid') : undefined}
        data-testid={testId}
      />
    </div>
  )
}
