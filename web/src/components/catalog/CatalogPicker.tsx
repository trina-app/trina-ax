// The one way to pick one of many services, connectors, templates or kinds (docs/decisions/20261212-catalog-picker-grid.md):
// a compact grid of tiles, not a tall column of two- and three-line rows. Every catalog picker uses it, so they cannot
// drift apart again (guard: web/test/unit/catalog-picker.test.tsx, CATALOG_PICKERS).
//   - a tile is the item's mark, its name and at most one short line (cut, the whole line on hover). What it needs ("필요:
//     …"), long descriptions and footnotes belong to the next step (the item's guide, its connect page), never the tile
//   - 2 columns on a phone, 3 in a dialog, 4 where there is room (container widths, so a dialog and a page agree)
//   - a search field on top when there are more than SEARCH_FROM items; it looks in every category
//   - categories are one row of chips (전체 first), never stacked headings; a category may stay out of 전체 (`inAll`:
//     a fold such as "다른 서비스" is a chip at the end, not a "더 보기" link)
//   - `pinned` items (a catch-all such as "다른 앱") close every view as ordinary tiles, a search's too (the way out when
//     nothing matches): no "다른 방법" section
//   - in a dialog (`fixed`) the picker has one height whatever is shown, and only the grid scrolls: choosing a chip or
//     typing never makes the dialog jump
// Plain lists (files, people, rooms) keep their one-line rows (list/List.tsx ListRow); this is only for catalogs.
import clsx from 'clsx'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocale, useT } from '../../i18n'
import { SearchBox } from '../../pages/admin/common'
import { useEdgeFade } from '../ui'

/** More items than this: the search field shows. */
export const SEARCH_FROM = 8

export interface CatalogItem {
  id: string
  name: string
  /** the item's mark, about 28 px */
  icon: ReactNode
  /** at most one short line under the name (what it posts, what it is); cut to one line */
  line?: string
  /** a category's id (CatalogCategory); none: shown under 전체 only */
  category?: string
  /** closes every view (전체 and each category), as a tile (a catch-all) */
  pinned?: boolean
  /** more words the search matches (a service's other names) */
  keywords?: readonly string[]
  /** a small mark at the tile's top right (연결됨, 팀) */
  badge?: ReactNode
  disabled?: boolean
  testId?: string
  data?: Record<`data-${string}`, string | undefined>
}

/** Where the picker was left, kept by its owner across screens (an item's guide and Back must not lose it; QA TC-2386):
 * the chosen chip and how far the grid was scrolled. The picker reads it when it opens and writes it as it changes. */
export interface CatalogMemory { cat: string | null; scroll: number }

export interface CatalogCategory {
  id: string
  label: string
  /** false: its items are not under 전체, only behind its chip (and in the search): a fold, such as "다른 서비스" */
  inAll?: boolean
}

export function CatalogPicker({ items, categories = [], onPick, searchLabel, lead, footer, fixed = false, startCategory, memory, testId = 'catalog' }: {
  items: readonly CatalogItem[]
  categories?: readonly CatalogCategory[]
  onPick: (id: string) => void
  /** the search field's label and placeholder ("서비스 검색") */
  searchLabel: string
  /** one short line above the grid, only when it is needed to choose */
  lead?: ReactNode
  /** one line under the grid (how many more may be added) */
  footer?: ReactNode
  /** in a dialog: one fixed height, only the grid scrolls */
  fixed?: boolean
  /** the chip chosen when it first opens (else 전체) */
  startCategory?: string
  /** where it was left (CatalogMemory) */
  memory?: CatalogMemory
  testId?: string
}) {
  const t = useT()
  const locale = useLocale()
  const gridId = useId()
  const first = memory?.cat ?? startCategory
  const [cat, setCatState] = useState<string>(first && categories.some((c) => c.id === first) ? first : 'all')
  const setCat = (id: string) => { setCatState(id); if (memory) { memory.cat = id; memory.scroll = 0 } }
  const [q, setQ] = useState('')
  const query = q.trim().toLocaleLowerCase(locale)
  const chips = categories.filter((c) => items.some((it) => it.category === c.id))
  // the chosen chip's items (or what the search found anywhere), then the catch-alls: they are the way out when nothing
  // matches, so a search keeps them too
  const body = useMemo(() => {
    const rest = items.filter((it) => !it.pinned)
    if (query) return rest.filter((it) => [it.name, it.line, ...(it.keywords ?? [])].some((s) => !!s && s.toLocaleLowerCase(locale).includes(query)))
    const hidden = new Set(categories.filter((c) => c.inAll === false).map((c) => c.id))
    return cat === 'all' ? rest.filter((it) => !(it.category && hidden.has(it.category))) : rest.filter((it) => it.category === cat)
  }, [items, categories, cat, query, locale])
  const shown = [...body, ...items.filter((it) => it.pinned)]
  // a new chip or search starts the grid at its top
  const grid = useRef<HTMLDivElement>(null)
  const opened = useRef(false)
  useEffect(() => {
    if (!opened.current) { opened.current = true; return }
    if (grid.current) grid.current.scrollTop = 0
  }, [cat, query])
  // back where it was left, and where it is now kept
  useLayoutEffect(() => {
    const box = grid.current
    if (!box || !memory) return
    if (memory.scroll) box.scrollTop = memory.scroll
    const keep = () => { memory.scroll = box.scrollTop }
    box.addEventListener('scroll', keep, { passive: true })
    return () => box.removeEventListener('scroll', keep)
  }, [memory])
  const chipRow = useRef<HTMLDivElement>(null)
  useEdgeFade(chipRow)
  const searching = !!query
  return (
    <div className={clsx('@container flex min-h-0 flex-col', fixed && 'h-[min(29rem,calc(var(--app-h,100dvh)-9rem))]')} data-testid={testId} data-catalog-picker="">
      {lead && <div className="shrink-0 pb-3 text-sm text-muted">{lead}</div>}
      {items.length > SEARCH_FROM && (
        // its own box: the field grows sideways only (SearchBox fills a row on a phone)
        <div className="flex shrink-0"><SearchBox value={q} onChange={setQ} label={searchLabel} testId={`${testId}-search`} className="w-full" /></div>
      )}
      {chips.length > 1 && (
        <div ref={chipRow} role="group" aria-label={t('catalog.categories')} aria-controls={gridId} className={clsx('scroll-thin edge-fade -mx-1 flex shrink-0 gap-1.5 overflow-x-auto px-1 pt-3 pb-1', searching && 'opacity-50')} data-testid={`${testId}-chips`}>
          {[{ id: 'all', label: t('catalog.all') }, ...chips].map((c) => {
            const on = !searching && cat === c.id
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                onClick={() => { setQ(''); setCat(c.id) }}
                className={clsx('inline-flex h-8 shrink-0 items-center rounded-full border px-3 text-xs font-medium whitespace-nowrap max-md:h-11 max-md:px-3.5', on ? 'border-accent bg-accent/10 text-accent-text' : 'border-line text-muted hover:bg-hover hover:text-ink')}
                data-testid={`${testId}-chip`}
                data-chip={c.id}
              >
                {c.label}
              </button>
            )
          })}
        </div>
      )}
      <div ref={grid} id={gridId} className={clsx('scroll-thin -mx-1 min-h-0 px-1 pt-2 pb-1', fixed && 'flex-1 overflow-y-auto overscroll-contain')}>
        {query && !body.length && <p className="pt-1 pb-3 text-sm text-muted" role="status" data-testid={`${testId}-none`}>{t('catalog.noMatch', { q: q.trim() })}</p>}
        {shown.length > 0 && (
          <ul className="grid grid-cols-2 gap-2 @sm:grid-cols-3 @2xl:grid-cols-4" data-testid={`${testId}-grid`}>
            {shown.map((it) => (
              <li key={it.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onPick(it.id)}
                  disabled={it.disabled}
                  title={it.line ? `${it.name} · ${it.line}` : it.name}
                  className="relative flex h-full min-h-16 w-full min-w-0 items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2.5 text-left hover:border-line-strong hover:bg-hover focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-surface"
                  data-testid={it.testId ?? `${testId}-tile`}
                  data-id={it.id}
                  {...it.data}
                >
                  <span aria-hidden className="flex size-7 shrink-0 items-center justify-center">{it.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{it.name}</span>
                    {it.line && <span className="block truncate text-xs text-faint">{it.line}</span>}
                  </span>
                  {it.badge && <span className="absolute top-1.5 right-1.5 flex">{it.badge}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {footer && <div className="shrink-0 pt-3 text-xs text-muted">{footer}</div>}
    </div>
  )
}
