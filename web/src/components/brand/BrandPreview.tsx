// The brand kit's live preview (Admin › Brand, pages/admin/Brand.tsx): a cover slide, a numbers slide and a document's
// first page drawn with the kit's tokens (shared/src/brand-tokens.ts), the same CSS properties the artifacts' HTML frame
// will get. A picture drawn small at fixed pixel sizes (like the install pictures, web/test/unit/type-scale-source.test.ts
// PICTURES), aria-hidden: the page says in words what it shows. Sample words only, nothing from the team's files.
import type { CSSProperties } from 'react'
import { brandTokens, type BrandKitFields, type BrandTokens } from '@mycel/shared'
import { useT } from '../../i18n'

/** A cover slide, a numbers slide and a document's first page, drawn with the tokens (the CSS properties the HTML frame
 * will get). Sample words only; nothing from the team's files. */
export function BrandPreview({ tokens, kit, logoUrl }: { tokens: BrandTokens; kit: BrandKitFields; logoUrl: string | null }) {
  const t = useT()
  const vars = { ...tokens.css, fontFamily: 'var(--font)' } as CSSProperties
  const c = tokens.colors
  const foot = (n: number) => (
    <div className="mt-auto flex items-center gap-2 pt-1 text-[8px] leading-none" style={{ color: c.muted }}>
      <span className="min-w-0 truncate">{kit.footer}</span>
      {kit.confidential && <span className="shrink-0 rounded-sm border px-1 py-px font-semibold" style={{ borderColor: c.accent, color: c.accent }}>{t('brand.confidential.mark')}</span>}
      {kit.pageNumbers && <span className="ml-auto shrink-0 tabular-nums">{n}</span>}
    </div>
  )
  const logo = logoUrl && <img src={logoUrl} alt="" className="h-4 w-auto max-w-16 object-contain" data-testid="brand-preview-logo" />
  return (
    <div className="flex flex-col gap-3" aria-hidden style={vars} data-look={tokens.look} data-testid="brand-preview-frames">
      {/* cover */}
      <div className="flex aspect-video flex-col rounded-xl border border-line p-4 shadow-sm" style={{ background: c.cover, color: c.onCover }} data-testid="brand-preview-cover">
        <div className="flex items-center gap-2">{logo}<span className="truncate text-[10px] font-medium opacity-80">{kit.name}</span></div>
        <div className="mt-auto">
          <div className="mb-1.5 h-1 w-8 rounded-full" style={{ background: c.cover === c.brand ? c.onCover : c.brand }} />
          <p className="text-[16px] leading-tight font-semibold">{t('brand.preview.coverTitle')}</p>
          <p className="mt-0.5 text-[11px] opacity-80">{t('brand.preview.coverSub')}</p>
        </div>
      </div>
      {/* numbers */}
      <div className="flex aspect-video flex-col rounded-xl border border-line p-4 shadow-sm" style={{ background: c.paper, color: c.ink }} data-testid="brand-preview-kpi">
        <p className="text-[12px] font-semibold" style={{ color: c.accent }}>{t('brand.preview.kpiTitle')}</p>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {([['brand.preview.kpi1', '1,240', 0.82], ['brand.preview.kpi2', '128', 0.64], ['brand.preview.kpi3', '37%', 0.37]] as const).map(([k, v, f], i) => (
            <div key={k} className="rounded-md p-2" style={{ background: c.panel }}>
              <p className="truncate text-[9px]" style={{ color: c.muted }}>{t(k)}</p>
              <p className="text-[14px] font-semibold tabular-nums">{v}</p>
              <div className="mt-1 h-1 rounded-full" style={{ background: c.line }}>
                <div className="h-1 rounded-full" style={{ width: `${f * 100}%`, background: i === 1 ? c.brand2 : c.brand }} />
              </div>
            </div>
          ))}
        </div>
        {foot(2)}
      </div>
      {/* document */}
      <div className="mx-auto flex aspect-[1/1.2] w-3/4 flex-col rounded-md border border-line p-4 shadow-sm" style={{ background: tokens.look === 'ink' ? '#ffffff' : c.paper, color: '#111111' }} data-testid="brand-preview-doc">
        <div className="flex items-center gap-2 border-b pb-1.5" style={{ borderColor: c.brand }}>
          {logo}<span className="ml-auto truncate text-[8px]" style={{ color: c.muted }}>{kit.name}</span>
        </div>
        <p className="mt-2 text-[13px] font-semibold" style={{ color: tokens.look === 'ink' ? brandTokens({ ...kit, theme: 'paper' }).colors.accent : c.accent }}>{t('brand.preview.docTitle')}</p>
        <p className="mt-1 text-[9px] leading-relaxed" style={{ color: '#333333' }}>{t('brand.preview.docBody')}</p>
        <div className="mt-2 space-y-1">
          {[0.92, 0.84, 0.6].map((w) => <div key={w} className="h-1 rounded-full" style={{ width: `${w * 100}%`, background: '#e6e4df' }} />)}
        </div>
        {foot(1)}
      </div>
    </div>
  )
}
