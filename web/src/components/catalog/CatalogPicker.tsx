// The one way to pick one of many services, connectors, templates or kinds (docs/decisions/20261212-catalog-picker-grid.md):
// a compact grid of tiles, not a tall column of two- and three-line rows. Every catalog picker uses it, so they cannot
// drift apart again (guard: web/test/unit/catalog-picker.test.tsx, CATALOG_PICKERS).
//   - a tile is the item's mark, its name and at most one short line (cut, the whole line on hover); name and line share
//     two lines, so a long name reads whole and its line goes to the hover title. What it needs ("필요:
//     …"), long descriptions and footnotes belong to the next step (the item's guide, its connect page), never the tile
//   - 2 columns on a phone, 4 on a computer: a dialog is Modal size="catalog" (880 px, ui.tsx MODAL_SIZES), wide enough
//     for four (container widths, so a dialog and a page agree); owner 12-12: no tall narrow column
//   - a search field on top when there are more than SEARCH_FROM items; it looks in every category
//   - categories are one row of chips (전체 first), never stacked headings; a category may stay out of 전체 (`inAll`:
//     a fold such as "다른 서비스" is a chip at the end, not a "더 보기" link)
//   - `pinned` items (a catch-all such as "다른 앱") close every view as ordinary tiles, a search's too (the way out when
//     nothing matches): no "다른 방법" section
//   - in a dialog (`fixed`) the picker has one height whatever is shown, and only the grid scrolls: choosing a chip or
//     typing never makes the dialog jump. On a computer that height is short (24rem: four columns need few rows)
// Plain lists (files, people, rooms) keep their one-line rows (list/List.tsx ListRow); this is only for catalogs.
import clsx from 'clsx'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useLocale, useT } from '../../i18n'
import { SearchBox } from '../../pages/admin/common'
import { useEdgeFade } from '../ui'
import { edgeFade } from '../../lib/edgeFade'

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
  /** the line's test id (a state said in the line: "아직 설정 안 됨") */
  lineTestId?: string
  /** one small control at the tile's right, beside its button (a page's + that connects at once, "설정"): icon-size
   * (32 px, an IconButton or an icon link with a label and a tooltip), never words, which take the name's and the
   * line's room (QA 0.50.0 walk), and never a second line. A narrow grid (a phone's two columns) shows no control:
   * the whole tile opens the item, whose next screen has that action as its main button */
  action?: ReactNode
  /** the line is a reason to read (why it cannot be connected): up to two lines, never cut to one */
  lineWrap?: boolean
  disabled?: boolean
  /** the tile's button */
  testId?: string
  data?: Record<`data-${string}`, string | undefined>
  /** the tile itself (its <li>): a test id and data-* */
  cardTestId?: string
  cardData?: Record<`data-${string}`, string | undefined>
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

export function CatalogPicker({ items, categories = [], onPick, searchLabel, searchable = true, countLabel, focusSearch, selected, lead, footer, fixed = false, startCategory, memory, testId = 'catalog' }: {
  items: readonly CatalogItem[]
  categories?: readonly CatalogCategory[]
  onPick: (id: string) => void
  /** the search field's label and placeholder ("서비스 검색") */
  searchLabel: string
  /** false: the page's own search field filters the items (Connectors' title row), none of its own */
  searchable?: boolean
  /** what a search found, said to a screen reader once the typing pauses ("앱 3개"); nothing at zero (the empty line) */
  countLabel?: (n: number) => string
  /** the dialog opens with the keyboard in the search field */
  focusSearch?: boolean
  /** a choice inside a form (one of a few tools): the grid is a radio group (role radiogroup, each tile a radio with
   * aria-checked, the arrow keys move the choice) and this is the chosen one */
  selected?: string | null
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
  // in a dialog: the grid's bottom fades while more is below (UX review 12-12: four whole rows said nothing of the rest)
  useLayoutEffect(() => {
    const el = grid.current
    if (!fixed || !el) return
    const update = () => {
      if (edgeFade(el.scrollTop, el.scrollHeight, el.clientHeight).end) el.setAttribute('data-fade-end', '')
      else el.removeAttribute('data-fade-end')
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    ro?.observe(el)
    if (el.firstElementChild) ro?.observe(el.firstElementChild)
    return () => { el.removeEventListener('scroll', update); ro?.disconnect() }
  }, [fixed, cat, query, items.length])
  // a narrow grid (under 24rem, a phone's two columns): no control beside a tile; the tile opens the item
  const root = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth > 0 && el.clientWidth < 384))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const radio = selected !== undefined
  const radioKeys = (e: KeyboardEvent<HTMLUListElement>) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
    const step = keys[e.key]
    if (!radio || !step) return
    const live = shown.filter((it) => !it.disabled)
    if (!live.length) return
    e.preventDefault()
    const at = live.findIndex((it) => it.id === selected)
    const next = live[(at + step + live.length) % live.length]!
    onPick(next.id)
    e.currentTarget.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.id)}"]`)?.focus()
  }
  const searching = !!query
  return (
    <div ref={root} className={clsx('@container flex min-h-0 flex-col', fixed && 'h-[min(29rem,calc(var(--app-h,100dvh)-9rem))] sm:h-[min(24rem,calc(var(--app-h,100dvh)-9rem))]')} data-testid={testId} data-catalog-picker="">
      {lead && <div className="shrink-0 pb-3 text-sm text-muted">{lead}</div>}
      {searchable && items.length > SEARCH_FROM && (
        // its own box: the field grows sideways only (SearchBox fills a row on a phone)
        <div className="flex shrink-0"><SearchBox value={q} onChange={setQ} label={searchLabel} testId={`${testId}-search`} autoFocus={focusSearch} className="w-full" /></div>
      )}
      {countLabel && <p className="sr-only" role="status" aria-live="polite" data-testid={`${testId}-count`}>{query && body.length ? countLabel(body.length) : ''}</p>}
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
      <div ref={grid} id={gridId} className={clsx('scroll-thin -mx-1 min-h-0 px-1 pt-2 pb-1', fixed && 'edge-fade-y flex-1 overflow-y-auto overscroll-contain')}>
        {/* nothing found: this one line is the status (the count above says nothing at zero: QA 0.51.0 walk, "앱 0개") */}
        {query && !body.length && <p className="px-2 py-6 text-center text-sm break-words text-muted" role="status" data-testid={`${testId}-none`}>{t('catalog.noMatch', { q: q.trim() })}</p>}
        {shown.length > 0 && (
          <ul className="grid grid-cols-2 gap-2 @sm:grid-cols-3 @2xl:grid-cols-4" data-testid={`${testId}-grid`}
            role={radio ? 'radiogroup' : undefined} aria-label={radio ? searchLabel : undefined} onKeyDown={radio ? radioKeys : undefined}>
            {shown.map((it, i) => {
              const control = !narrow && it.action
              const checked = radio && selected === it.id
              return (
                <li key={it.id} className="relative min-w-0" role={radio ? 'none' : undefined} data-testid={it.cardTestId} {...it.cardData}>
                  <button
                    type="button"
                    onClick={() => onPick(it.id)}
                    disabled={it.disabled}
                    role={radio ? 'radio' : undefined}
                    aria-checked={radio ? checked : undefined}
                    // a radio group is one Tab stop: the chosen tile, else the first
                    tabIndex={radio ? (checked || (!selected && i === 0) ? 0 : -1) : undefined}
                    title={it.line ? `${it.name} · ${it.line}` : it.name}
                    className={clsx('flex h-full min-h-16 w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2.5 text-left hover:bg-hover focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-surface', checked ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong', control && 'pr-12 max-md:pr-14')}
                    data-testid={it.testId ?? `${testId}-tile`}
                    data-id={it.id}
                    {...it.data}
                  >
                    <span aria-hidden className="flex size-7 shrink-0 items-center justify-center">{it.icon}</span>
                    {it.lineWrap ? (
                      // a reason to read: three lines for the name and the reason together, so the tile is as high as
                      // before: a one-line name keeps the reason's two. A two-line name leaves no whole line for it
                      // (QA 0.51.0 walk: "Chrome DevTools" over a cut reason): the column wraps it out of the box (a
                      // column flex box no higher than three lines), whole in the title, so the tile reads as a name
                      <span className="flex max-h-13 min-w-0 flex-1 flex-col flex-wrap overflow-hidden" data-tile-text="">
                        <span className="line-clamp-2 w-full text-sm leading-5 font-medium break-words text-ink">{it.name}</span>
                        {it.line && <span className="line-clamp-2 w-full text-xs leading-4 break-words text-faint" data-testid={it.lineTestId}>{it.line}</span>}
                      </span>
                    ) : (
                      // the name and its line share two lines (QA 0.50.0 walk: "Google D…" in four columns): a name
                      // that fits one line keeps its line under it; a long name takes both and pushes its line out of
                      // the box (whole in the title). The tile keeps its height, so the grid stays even
                      <span className="max-h-10 min-w-0 flex-1 overflow-hidden" data-tile-text="">
                        <span className="line-clamp-2 text-sm leading-5 font-medium break-words text-ink">{it.name}</span>
                        {it.line && <span className="block truncate text-xs leading-4 text-faint" data-testid={it.lineTestId}>{it.line}</span>}
                      </span>
                    )}
                  </button>
                  {control && <span className="absolute inset-y-0 right-1.5 flex items-center">{it.action}</span>}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {footer && <div className="shrink-0 pt-3 text-xs text-muted">{footer}</div>}
    </div>
  )
}
