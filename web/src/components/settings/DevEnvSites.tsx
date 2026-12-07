// Settings > Dev environment sites (srt runner, docs/DECISIONS.md "Dev environment: sites a person allows"): the sites
// this person allowed "always" from a chat's site card, with Remove, and her own Full internet switch, "AI command
// internet: all sites" (shown first; turning it on asks first, with the warning; the chat's site card turns it on too,
// docs/decisions/20261207-devenv-net-one-card.md; off and disabled while the team's "allow all sites" policy is off). Only her own commands use them. With the team's No network there is
// nothing to allow: the section says so and shows nothing else. The dialog shows this section only while the server
// says the dev environment is on for her (GET /api/dev-env/sites state is not 'off'). On a phone it is the last part
// of 트리나에게 허용한 것 (`part`, pages/Settings.tsx): a heading like the other parts', the Full internet switch as a row
// without a frame, 44 px targets.
import clsx from 'clsx'
import { Globe, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DevEnvMySites } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { ErrorNote, IconButton, Skeleton, Switch, confirmDialog } from '../ui'

export function DevEnvSites({ part = false }: { part?: boolean }) {
  const t = useT()
  const locale = useLocale()
  const [r, setR] = useState<DevEnvMySites | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => api.call(API.myDevEnvSites).then((x) => { setR(x); setError(null) }, (e) => setError(errorText(e, locale, t('error.network'))))
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const act = async (fn: () => Promise<DevEnvMySites>) => {
    setBusy(true)
    try { setR(await fn()) } catch (e) { toast({ level: 'error', text: errorText(e, locale, t('error.network')) }) } finally { setBusy(false) }
  }
  const remove = async (host: string) => {
    if (!await confirmDialog({ title: t('devEnvSites.removeTitle', { host }), body: t('devEnvSites.removeBody'), confirm: t('devEnvSites.removeConfirm'), danger: true })) return
    await act(() => api.call(API.removeMyDevEnvSite, { body: { host } }))
  }
  const full = async (on: boolean) => {
    if (!r) return
    if (on) {
      const ok = await confirmDialog({
        title: t('devEnvSites.fullTitle'),
        body: <div className="space-y-2" data-testid="dev-env-full-warning"><p className="font-semibold text-danger">{t('devEnvSites.fullWarning')}</p><p>{t('devEnvSites.fullWarningMore')}</p></div>,
        confirm: t('devEnvSites.fullTurnOn'), danger: true,
      })
      if (!ok) return
    }
    await act(() => api.call(API.setMyDevEnvFullInternet, { body: on ? { on, acceptWarning: r.fullWarningVersion } : { on } }))
  }

  return (
    <section className={clsx('space-y-5', part && 'border-t border-line pt-5')} data-testid="dev-env-sites" data-part={part ? '' : undefined}>
      <div>
        {part ? <h3 className="text-title-sm font-semibold">{t('settings.devEnvSites')}</h3> : <h2 className="text-title font-semibold">{t('settings.devEnvSites')}</h2>}
        <p className="mt-1 text-sm text-muted">{t('devEnvSites.intro')}</p>
      </div>
      {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
      {!r && !error && <Skeleton lines={3} />}
      {r?.state === 'no_network' && <p className="rounded-xl border border-line p-4 text-sm" data-testid="dev-env-sites-no-network">{t('devEnvSites.noNetwork')}</p>}
      {r?.state === 'on' && (
        <>
          {/* the main choice first: every site for the AI's commands (the chat's site card turns it on too). The team's
              "allow all sites" policy off: shown off and disabled, with why */}
          {r.fullAvailable && (
            <div className={clsx('space-y-2', part ? 'py-1' : 'rounded-xl border border-line p-4')} data-testid="dev-env-full">
              <div className="flex items-center gap-3">
                <label htmlFor="dev-env-full-switch" className="flex-1 text-sm font-medium">{t('devEnvSites.full')}</label>
                <Switch id="dev-env-full-switch" external checked={r.fullInternet} disabled={busy || (!!r.fullTeamOff && !r.fullInternet)} label={t('devEnvSites.full')} onChange={(v) => void full(v)} testId="dev-env-full-switch" />
              </div>
              <p className="text-xs text-muted">{r.fullTeamOff ? t('devEnvSites.fullTeamOff') : t('devEnvSites.fullHint')}</p>
              {r.fullInternet && <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-xs font-medium text-warn" data-testid="dev-env-full-on">{t('devEnvSites.fullOn')}</p>}
            </div>
          )}
          <div>
            <h3 className="mb-2 text-title-sm font-semibold">{t('devEnvSites.mine', { count: r.sites.length, max: r.maxSites })}</h3>
            {!r.sites.length && <p className="text-sm text-muted" data-testid="dev-env-sites-empty">{t('devEnvSites.empty')}</p>}
            <ul className="divide-y divide-line" data-testid="dev-env-sites-list">
              {r.sites.map((s) => (
                <li key={s.host} className="flex items-center gap-3 py-2" data-testid="dev-env-site">
                  <Globe size={16} className="shrink-0 text-muted" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="break-all font-mono text-sm">{s.host}</p>
                    <p className="text-xs text-faint">{formatDateTime(s.createdAt, locale)}</p>
                  </div>
                  <IconButton label={t('devEnvSites.remove', { host: s.host })} className={part ? 'touch-hit' : undefined} disabled={busy} onClick={() => void remove(s.host)} data-testid="dev-env-site-remove">
                    <Trash2 size={16} />
                  </IconButton>
                </li>
              ))}
            </ul>
          </div>
          <details className="text-sm">
            <summary className={clsx('cursor-pointer text-muted', part && 'py-3')}>{t('devEnvSites.team')}</summary>
            <ul className="mt-2 space-y-0.5 font-mono text-xs text-faint" data-testid="dev-env-team-sites">
              {r.teamSites.map((h) => <li key={h} className="break-all">{h}</li>)}
            </ul>
          </details>
        </>
      )}
    </section>
  )
}
