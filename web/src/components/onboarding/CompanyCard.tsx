// 회사 소개's company card (docs/decisions/20261213-company-profile-card.md): the welcome steps' saved state shows the
// company as one lean card: the logo (the team logo, else the one the website reading found, else the company's
// initial), the name, the website as a link, the summary line with Edit (`children`), and up to four small photos that
// "저장하고 계속" puts into the brand folder (none: nothing). Every picture is the server's stored copy
// (GET /api/onboarding/welcome/brand/preview names them), never the website's address.
import { Building2, ExternalLink } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { WELCOME_BRAND_PREVIEW_PHOTOS, type WelcomeBrandPreview } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { useT } from '../../i18n'
import { shortUrl } from './ProfileStep'

/** undefined while it loads; null when it could not be read (the card then shows the initial and no photos) */
export type BrandPreviewState = WelcomeBrandPreview | null | undefined

/** What the card shows, for a saved profile's `site` (null: no saved profile, nothing to show), read again when `again`
 * changes (a save). Another website starts over from loading (the old site's logo and photos never show under the new
 * one). The reading keeps pictures in the background for a moment after its answer, so a first answer with fewer than
 * WELCOME_BRAND_PREVIEW_PHOTOS photos is asked once more a few seconds later. */
export function useBrandPreview(site: string | null, again: number): BrandPreviewState {
  const [preview, setPreview] = useState<BrandPreviewState>(undefined)
  const shown = useRef<string | null>(null)
  useEffect(() => {
    if (site === null) return
    if (shown.current !== site) { shown.current = site; setPreview(undefined) }
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = (retry: boolean) =>
      api.call(API.welcomeBrandPreview).then(
        (r) => {
          if (!live) return
          setPreview(r)
          if (retry && r.photos.length < WELCOME_BRAND_PREVIEW_PHOTOS) timer = setTimeout(() => void load(false), 3000)
        },
        () => { if (live) setPreview((p) => p ?? null) },
      )
    void load(true)
    return () => { live = false; if (timer) clearTimeout(timer) }
  }, [site, again])
  return preview
}

function LogoTile({ preview, name }: { preview: BrandPreviewState; name: string }) {
  const [broken, setBroken] = useState<string | null>(null)
  const box = 'flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line'
  if (preview === undefined) return <div className={`${box} animate-pulse bg-subtle`} aria-hidden data-testid="welcome-card-logo-loading" />
  const logo = preview?.logo
  if (logo && broken !== logo.src)
    return (
      // the team logo is already on its own tile; a website's logo may be see-through: a white tile reads in both themes
      <div className={`${box} ${logo.from === 'team' ? '' : 'bg-white p-1.5'}`}>
        <img src={logo.src} alt="" className="size-full object-contain" onError={() => setBroken(logo.src)} data-testid="welcome-card-logo" data-from={logo.from} />
      </div>
    )
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase()
  return (
    <div className={`${box} bg-subtle text-lg font-semibold text-ink`} aria-hidden data-testid="welcome-card-initial">
      {initial ?? <Building2 size={20} className="text-faint" />}
    </div>
  )
}

export function CompanyCard({ name, website, preview, children }: { name: string; website: string; preview: BrandPreviewState; children: ReactNode }) {
  const t = useT()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const photos = (preview?.photos ?? []).filter((p) => !hidden.has(p.src))
  const site = website.trim()
  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-4" data-testid="welcome-company-card">
      <div className="flex min-w-0 items-center gap-3">
        <LogoTile preview={preview} name={name || (site ? shortUrl(site) : '')} />
        <div className="min-w-0 space-y-0.5">
          {name && <p className="truncate font-semibold text-ink" data-testid="welcome-card-name">{name}</p>}
          {site && (
            <a href={site} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1 text-sm text-muted hover:text-ink" data-testid="welcome-profile-site">
              <span className="min-w-0 truncate">{shortUrl(site)}</span>
              <ExternalLink size={13} className="shrink-0" aria-hidden />
            </a>
          )}
        </div>
      </div>
      {children}
      {photos.length > 0 && (
        <ul className="grid grid-cols-4 gap-2" aria-label={t('welcome.card.photos')} data-testid="welcome-card-photos">
          {photos.map((p) => (
            <li key={p.src} className="overflow-hidden rounded-lg border border-line bg-subtle">
              <img src={p.src} alt="" width={p.width} height={p.height} loading="lazy" className="aspect-[4/3] w-full object-cover"
                onError={() => setHidden((h) => new Set(h).add(p.src))} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
