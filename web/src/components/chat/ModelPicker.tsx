// The composer's AI picker (docs/decisions/20261208-engine-picker-t3-style.md), shaped like T3 Code's model picker
// (MIT; its layout only, in Trina's own tokens and words: NOTICE): a rail of the engines the person may use (favourites
// first), the chosen engine's models with search, ⌘1…⌘4, a star and "Show more", the current model's reasoning levels
// beside them, and a footer with the permission mode (Local Claude Code's Ask / Auto-edit / Full access, or the server
// engine's Auto mode). A computer gets a panel by the button; a phone a bottom sheet with the same parts stacked.
// Who may pick, which engines are on and the billing hints are as before (EngineMenu.tsx showsEnginePicker, the store).
import clsx from 'clsx'
import { Check, ChevronDown, Laptop, Plug, Search, Star } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { nearestEffort, type Effort, type EngineId } from '@mycel/shared/api'
import { useT, type MessageKey } from '../../i18n'
import { usePopoverFit } from '../../lib/popoverFit'
import { isDesktop } from '../../lib/desktop'
import { useOverlayEntry } from '../../lib/backCloses'
import { ENGINE_LABEL, LEVEL_KEY, modelHintKey } from './EngineMenu'
import { Tooltip } from '../Tooltip'
import type { EngineChoice } from './Composer'

/** `older`: an earlier version, folded under "Show more" (as T3 Code's older models) unless it is a favourite */
export type PickerModel = { id: string; label: string; efforts?: Effort[]; older?: true }
type Models = Partial<Record<EngineId, PickerModel[]>>

/** where an engine runs, in one line (the rail's tooltip, the list's heading) */
export const ENGINE_WHERE: Record<EngineId, MessageKey> = {
  'claude-code': 'composer.picker.where.server', codex: 'composer.picker.where.server', api: 'composer.picker.where.api', 'local-claude': 'composer.picker.where.local',
}
/** models listed before "Show more" (all of them while searching) */
export const MODELS_SHOWN = 6
/** ⌘1…⌘4 pick the list's first four models */
export const SHORTCUTS = 4
const FAV_KEY = 'modelPicker.favorites'

/** this browser's favourite models, `<engine>|<model>` (a per-viewer convenience; without storage there are none) */
export function readFavorites(): string[] {
  try { const v = JSON.parse(localStorage.getItem(FAV_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 40) : [] } catch { return [] }
}
function writeFavorites(v: string[]) { try { localStorage.setItem(FAV_KEY, JSON.stringify(v)) } catch { /* private window: kept for this visit */ } }
const favKey = (engine: EngineId, model: string) => `${engine}|${model}`

/** The reasoning levels a model takes: its own list (Local Claude Code's older models), else its engine's; none for an
 * engine that takes no depth (the API engine). */
export function levelsFor(engine: EngineId | undefined, model: string | null | undefined, models: Models | undefined, efforts: Partial<Record<EngineId, Effort[]>> | undefined): Effort[] {
  if (!engine) return []
  const own = model ? models?.[engine]?.find((m) => m.id === model)?.efforts : undefined
  return own ?? efforts?.[engine] ?? []
}

/** The models a list shows: the rail's engine (or the favourites), filtered by the search words (every word in the
 * name or id, any case), "Show more" folding the rest: the older versions when the engine marks them (the current ones
 * and favourites stay; docs/decisions/20261209-coding-chat-local-claude.md), else all past MODELS_SHOWN. */
export function listedModels(o: { tab: EngineId | 'fav'; models: Models | undefined; favorites: string[]; query: string; more: boolean; engines: readonly EngineId[] }): { engine: EngineId; model: PickerModel }[] {
  const all: { engine: EngineId; model: PickerModel }[] = o.tab === 'fav'
    ? o.favorites.flatMap((k) => {
        const [e, id] = k.split('|') as [EngineId, string]
        const m = o.engines.includes(e) ? o.models?.[e]?.find((x) => x.id === id) : undefined
        return m ? [{ engine: e, model: m }] : []
      })
    : (o.models?.[o.tab] ?? []).map((model) => ({ engine: o.tab as EngineId, model }))
  const words = o.query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length) return all.filter(({ model }) => words.every((w) => model.label.toLowerCase().includes(w) || model.id.toLowerCase().includes(w)))
  if (o.more) return all
  if (o.tab !== 'fav' && all.some(({ model }) => model.older)) return all.filter(({ engine, model }) => !model.older || o.favorites.includes(favKey(engine, model.id)))
  return all.slice(0, MODELS_SHOWN)
}

/** whether the list folds anything under "Show more" (searching: never) */
export function hasMore(o: { tab: EngineId | 'fav'; models: Models | undefined; favorites: string[] }): boolean {
  const all = o.tab === 'fav' ? o.favorites : o.models?.[o.tab] ?? []
  if (o.tab !== 'fav' && o.models?.[o.tab]?.some((m) => m.older)) return o.models[o.tab]!.some((m) => m.older && !o.favorites.includes(favKey(o.tab as EngineId, m.id)))
  return all.length > MODELS_SHOWN
}

const isMac = () => { try { return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) } catch { return false } }

/** An engine's mark: Claude's, Codex's, a plug for the API engine; Local Claude Code is Claude's with a laptop on it,
 * or Claude's alone (`plain`) in a coding chat, where it is the only Claude (docs/decisions/20261209-coding-chat-local-claude.md). */
export function EngineMark({ engine, size = 'sm', plain = false }: { engine: EngineId | undefined; size?: 'sm' | 'md'; plain?: boolean }) {
  const box = size === 'md' ? 'size-7 p-1' : 'size-4.5 p-0.5'
  if (!engine) return null
  if (engine === 'api') return <span aria-hidden className={clsx('flex shrink-0 items-center justify-center rounded-md border border-line bg-subtle text-muted', box)} data-mark="api"><Plug size={size === 'md' ? 14 : 10} /></span>
  return (
    <span aria-hidden className={clsx('relative flex shrink-0 items-center justify-center rounded-md border border-line bg-white', box)} data-mark={engine}>
      <img src={`/icons/connectors/${engine === 'codex' ? 'codex.svg' : 'claude.svg'}`} alt="" className="size-full object-contain" />
      {engine === 'local-claude' && !plain && (
        <span className="absolute -right-1.5 -bottom-1.5 flex items-center justify-center rounded-full border border-line bg-surface p-px text-ink" data-testid="local-mark">
          <Laptop size={size === 'md' ? 10 : 8} strokeWidth={2.5} />
        </span>
      )}
    </span>
  )
}

export interface ModelPickerProps {
  engines: EngineId[]
  models?: Models
  current: EngineChoice
  onPick: (c: EngineChoice) => void
  /** one engine: no rail (AP-032: the engine is no choice there) */
  modelsOnly?: boolean
  billing?: Partial<Record<EngineId, 'limit' | 'cost'>>
  /** the levels each engine takes (the store's `efforts`) */
  efforts?: Partial<Record<EngineId, Effort[]>>
  /** the team's default level (ticked while the chat has none) */
  teamEffort?: Effort | null
  /** the engine a chat without one runs on */
  defaultEngine: EngineId
  /** the footer's permission control (DevModeMenu, AutoModePill); none: no footer */
  footer?: ReactNode
  /** a small read-only mark of the permission mode on the button (Full access, Auto) */
  mark?: ReactNode
  phone: boolean
  /** the button's words ("Opus 5.5 · High") and its accessible name */
  label: string
  name: string
  /** a pill in a phone's card (Home) instead of the quiet text button */
  pill?: boolean
  /** a coding chat: Local Claude Code is the only Claude, with Claude's own mark (EngineMark `plain`) */
  plainLocal?: boolean
}

/** the button's words: the model (its family name once the mark shows the maker) and the level */
export function pickerButtonText(o: { engine: EngineId | undefined; model: string | null | undefined; models?: Models; level: string | null; fallback: string }): string {
  const { engine, model } = o
  const label = engine && model ? o.models?.[engine]?.find((m) => m.id === model)?.label ?? o.models?.['claude-code']?.find((m) => m.id === model)?.label ?? model
    : engine === 'api' ? o.models?.api?.[0]?.label : undefined
  const name = label ? (engine === 'codex' || engine === 'api' ? label : label.replace(/^Claude\s+/, '')) : engine ? ENGINE_LABEL[engine] : o.fallback
  return o.level ? `${name} · ${o.level}` : name
}

export function ModelPicker(p: ModelPickerProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const fit = usePopoverFit(open && !p.phone, button, panel, 460)
  useOverlayEntry(open && p.phone, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      const at = e.target as Node
      // (a dialog opened from the footer, Full access's confirm, is not outside)
      if ((at as Element).closest?.('[role="dialog"],[role="alertdialog"]')) return
      if (!panel.current?.contains(at) && !button.current?.contains(at)) setOpen(false)
    }
    // Escape closes it wherever the keyboard is (a phone's sheet holds no focus), unless a menu or dialog over it took it
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (document.querySelector('[role="alertdialog"],[role="dialog"]:not([data-testid="engine-list"])')) return
      e.preventDefault()
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', esc) }
  }, [open])
  const close = () => { setOpen(false); button.current?.focus() }
  // a phone's sheet: the keyboard (and a screen reader) goes into it as it opens
  useEffect(() => { if (open && p.phone) panel.current?.focus({ preventScroll: true }) }, [open, p.phone])
  /** Tab stays inside the open picker (aria-modal): from the last control to the first and back */
  const trap = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !panel.current) return
    const all = [...panel.current.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null || el === document.activeElement)
    if (!all.length) return
    const first = all[0]!, last = all.at(-1)!
    const at = document.activeElement
    if (e.shiftKey && (at === first || at === panel.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && (at === last || at === panel.current)) { e.preventDefault(); first.focus() }
  }
  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={p.name}
        onClick={() => setOpen((v) => !v)}
        className={clsx('touch-hit flex min-w-0 items-center gap-1.5 text-xs whitespace-nowrap',
          p.pill ? 'h-9 rounded-full border border-line px-3 text-label text-ink' : 'rounded-lg px-2 py-1.5 text-muted hover:bg-hover hover:text-ink')}
        data-testid="engine-picker"
        data-engine={p.current.engine ?? ''}
      >
        <EngineMark engine={p.current.engine ?? p.defaultEngine} plain={p.plainLocal} />
        <span className="min-w-0 truncate">{p.label}</span>
        {p.mark}
        <ChevronDown size={13} aria-hidden className="shrink-0" />
      </button>
      {open && (p.phone ? (
        <>
          <div aria-hidden className="fixed inset-0 z-30 bg-black/40" onClick={() => setOpen(false)} />
          <div ref={panel} role="dialog" aria-modal="true" tabIndex={-1} onKeyDown={trap} aria-label={t('composer.engine')} className="fixed inset-x-0 outline-none bottom-[var(--kb-inset,0px)] z-30 flex max-h-[calc(var(--app-h,100dvh)-var(--safe-top)-2rem)] flex-col rounded-t-2xl border border-line bg-surface pb-[max(0.5rem,var(--safe-bottom))] shadow-lg" data-testid="engine-list" data-layout="sheet">
            <PickerBody {...p} onDone={() => setOpen(false)} onEscape={close} />
          </div>
        </>
      ) : (
        <div ref={panel} role="dialog" aria-modal="true" tabIndex={-1} onKeyDown={trap} aria-label={t('composer.engine')} style={fit.style} data-side={fit.side}
          className="absolute right-0 z-30 flex w-[min(36rem,calc(100vw-2rem))] outline-none flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lg" data-testid="engine-list" data-layout="panel">
          <PickerBody {...p} onDone={() => setOpen(false)} onEscape={close} />
        </div>
      ))}
    </div>
  )
}

/** The picker's parts: rail · models · reasoning, then the footer (a phone: stacked). */
function PickerBody(p: ModelPickerProps & { onDone: () => void; onEscape: () => void }) {
  const t = useT()
  const listId = useId()
  const currentEngine = p.current.engine ?? p.defaultEngine
  const railEngines = p.modelsOnly ? [] : p.engines
  const [favorites, setFavorites] = useState<string[]>(readFavorites)
  const [tab, setTab] = useState<EngineId | 'fav'>(p.engines.includes(currentEngine) ? currentEngine : p.engines[0] ?? currentEngine)
  const [query, setQuery] = useState('')
  const [more, setMore] = useState(false)
  const [active, setActive] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!p.phone) search.current?.focus({ preventScroll: true }) }, [p.phone])
  const rows = useMemo(() => listedModels({ tab, models: p.models, favorites, query, more, engines: p.engines }), [tab, p.models, favorites, query, more, p.engines])
  const folds = useMemo(() => hasMore({ tab, models: p.models, favorites }), [tab, p.models, favorites])
  useEffect(() => { setActive(0) }, [tab, query])
  const levels = levelsFor(currentEngine, p.current.model, p.models, p.efforts)
  const levelNow = nearestEffort(p.current.effort ?? p.teamEffort ?? 'normal', levels)
  const mac = isMac()
  // ⌘1…⌘4 only in the desktop app: in a browser they switch Chrome's tabs
  const keys = isDesktop() && !p.phone

  const pickModel = (engine: EngineId, model: string | null) => {
    // the level goes along, the nearest the new engine takes (a Max picked for Local Claude Code becomes High on the
    // server's engines; the server keeps it so too)
    const engineLevels = p.efforts?.[engine] ?? []
    const effort = p.current.effort && engine !== p.current.engine && engineLevels.length ? nearestEffort(p.current.effort, engineLevels) : p.current.effort
    p.onPick({ engine, model, ...(effort !== undefined ? { effort } : {}) })
    p.onDone()
  }
  const pickLevel = (e: Effort) => p.onPick({ engine: p.current.engine, model: p.current.model, effort: e })
  const star = (engine: EngineId, model: string) => {
    const k = favKey(engine, model)
    const next = favorites.includes(k) ? favorites.filter((x) => x !== k) : [...favorites, k]
    setFavorites(next)
    writeFavorites(next)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); p.onEscape(); return }
    if (keys && (e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) {
      const n = Number(e.key) - 1
      if (n < SHORTCUTS && rows[n]) { e.preventDefault(); pickModel(rows[n]!.engine, rows[n]!.model.id) }
      return
    }
    if (e.target !== search.current) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(rows.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter' && rows[active]) { e.preventDefault(); pickModel(rows[active]!.engine, rows[active]!.model.id) }
  }
  const hint = (engine: EngineId, id: string) => {
    const k = p.billing ? modelHintKey(id, p.billing[engine]) : null
    return k ? t(k) : null
  }
  const where = tab === 'fav' ? null : tab

  const rail = railEngines.length > 0 && (
    <div role="tablist" aria-label={t('composer.picker.engines')} aria-orientation={p.phone ? 'horizontal' : 'vertical'}
      className={clsx('flex shrink-0 gap-1 bg-subtle p-1', p.phone ? 'overflow-x-auto border-b border-line' : 'w-12 flex-col overflow-y-auto border-r border-line')} data-testid="engine-rail">
      <RailButton selected={tab === 'fav'} onClick={() => setTab('fav')} label={t('composer.picker.favorites')} testId="rail-fav" phone={p.phone}>
        <Star size={16} aria-hidden className={clsx(tab === 'fav' ? 'fill-current text-accent-text' : 'text-muted')} />
      </RailButton>
      <span aria-hidden className={p.phone ? 'mx-0.5 w-px self-stretch bg-line' : 'my-0.5 h-px bg-line'} />
      {railEngines.map((id) => (
        <RailButton key={id} selected={tab === id} onClick={() => { setTab(id); setMore(false) }} label={`${ENGINE_LABEL[id]} · ${t(ENGINE_WHERE[id])}`} testId={`rail-${id}`} phone={p.phone} name={ENGINE_LABEL[id]}>
          <EngineMark engine={id} size="md" plain={p.plainLocal} />
        </RailButton>
      ))}
    </div>
  )

  const list = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {where && !p.modelsOnly && (
        <p className="truncate px-3 pt-2.5 text-xs text-muted" data-testid="engine-where">
          <span className="font-medium text-ink">{ENGINE_LABEL[where]}</span> · {t(ENGINE_WHERE[where])}
        </p>
      )}
      <label className="mx-2 mt-2 flex items-center gap-2 rounded-lg border border-line bg-subtle px-2.5 py-1.5 focus-within:border-accent">
        <Search size={14} aria-hidden className="shrink-0 text-faint" />
        <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('composer.picker.search')} aria-label={t('composer.picker.search')}
          aria-controls={listId} aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined}
          className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint" data-testid="model-search" />
      </label>
      <ul id={listId} role="listbox" aria-label={t('composer.engine')} className={clsx('min-h-0 flex-1 overflow-y-auto p-1', p.phone && 'max-h-[38dvh]')} data-testid="model-list">
        {tab !== 'fav' && !query && p.modelsOnly && (
          <li>
            <button type="button" role="option" aria-selected={!p.current.model} onClick={() => pickModel(tab, null)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-ink hover:bg-hover max-md:min-h-11" data-testid="engine-default-model">
              <span className="min-w-0 flex-1">{t('composer.defaultModel')}</span>
              {!p.current.model && <Check size={14} aria-hidden className="shrink-0 text-accent-text" />}
            </button>
          </li>
        )}
        {rows.map(({ engine, model }, i) => {
          const on = p.current.engine === engine && p.current.model === model.id
          const fav = favorites.includes(favKey(engine, model.id))
          const h = hint(engine, model.id)
          return (
            <li key={`${engine}:${model.id}`} className={clsx('group flex items-center rounded-lg', i === active && !p.phone && 'bg-hover', on && 'bg-accent-soft')}>
              <button id={`${listId}-${i}`} type="button" role="option" aria-selected={on} onClick={() => pickModel(engine, model.id)} onMouseEnter={() => setActive(i)}
                aria-keyshortcuts={keys && i < SHORTCUTS ? `${mac ? 'Meta' : 'Control'}+${i + 1}` : undefined}
                className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left max-md:min-h-11" data-testid="model-option" data-model={model.id} data-engine={engine}>
                {tab === 'fav' && <EngineMark engine={engine} plain={p.plainLocal} />}
                <span className="min-w-0 flex-1">
                  <span className={clsx('block truncate text-sm', on ? 'font-medium text-accent-text' : 'text-ink')}>{model.label}</span>
                  {h && <span className="block truncate text-xs text-faint">{h}</span>}
                </span>
                {on && <Check size={14} aria-hidden className="shrink-0 text-accent-text" />}
                {keys && i < SHORTCUTS && <kbd className="shrink-0 font-mono text-xs text-faint tabular-nums">{mac ? '⌘' : 'Ctrl+'}{i + 1}</kbd>}
              </button>
              <Tooltip label={t(fav ? 'composer.picker.unstar' : 'composer.picker.star', { model: model.label })}>
                <button type="button" onClick={() => star(engine, model.id)} aria-pressed={fav}
                  aria-label={t(fav ? 'composer.picker.unstar' : 'composer.picker.star', { model: model.label })}
                  className={clsx('touch-hit mr-1 shrink-0 rounded-md p-1.5 hover:bg-hover', fav ? 'text-accent-text' : 'text-faint opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100')}
                  data-testid="model-star">
                  <Star size={13} aria-hidden className={fav ? 'fill-current' : ''} />
                </button>
              </Tooltip>
            </li>
          )
        })}
        {rows.length === 0 && (
          <li className="px-3 py-3 text-sm text-muted" data-testid="model-none">{tab === 'fav' && !query ? t('composer.picker.noFavorites') : t('composer.picker.noMatch')}</li>
        )}
      </ul>
      {!query && folds && (
        <button type="button" onClick={() => setMore((v) => !v)} className="shrink-0 border-t border-line px-3.5 py-2 text-left text-xs text-muted hover:bg-hover hover:text-ink" data-testid="model-more">
          {t(more ? 'composer.picker.showLess' : 'composer.picker.showMore')}
        </button>
      )}
    </div>
  )

  const reasoning = (
    <div role="group" aria-label={t('composer.reasoning')} className={clsx('shrink-0', p.phone ? 'border-t border-line px-3 py-2' : 'w-36 border-l border-line p-1')} data-testid="effort-row">
      <p className={clsx('text-xs text-muted', p.phone ? 'pb-1.5' : 'px-2 pt-1.5 pb-1')}>{t('composer.reasoning')}</p>
      {levels.length === 0 ? (
        <p className={clsx('text-xs text-faint', !p.phone && 'px-2')} data-testid="effort-none">{t('composer.picker.noEffort')}</p>
      ) : (
        <div className={p.phone ? 'grid grid-flow-col auto-cols-fr gap-1' : 'flex flex-col'}>
          {levels.map((e) => {
            const on = e === levelNow
            return (
              <button key={e} type="button" role="option" aria-selected={on} onClick={() => pickLevel(e)}
                className={clsx('flex items-center gap-1.5 rounded-lg text-left text-sm', p.phone ? clsx('min-h-11 justify-center border px-1 text-xs', on ? 'border-accent bg-accent-soft font-medium text-accent-text' : 'border-line text-ink') : clsx('px-2 py-1.5 hover:bg-hover', on ? 'font-medium text-accent-text' : 'text-ink'))}
                data-testid={`effort-${e}`}>
                <span className="min-w-0 flex-1 truncate">{t(LEVEL_KEY[e])}</span>
                {on && !p.phone && <Check size={14} aria-hidden className="shrink-0" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKey}>
      <div className={clsx('flex min-h-0', p.phone ? 'flex-1 flex-col' : 'h-80 max-h-[60dvh] shrink')}>
        {rail}
        {list}
        {reasoning}
      </div>
      {p.footer && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-3 py-1.5" data-testid="picker-footer">
          <span className="truncate text-xs text-muted">{t('composer.picker.permission')}</span>
          {p.footer}
        </div>
      )}
    </div>
  )
}

function RailButton({ selected, onClick, label, testId, phone, name, children }: { selected: boolean; onClick: () => void; label: string; testId: string; phone: boolean; name?: string; children: ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={selected} onClick={onClick} title={label} aria-label={label}
      className={clsx('relative flex shrink-0 items-center justify-center rounded-lg transition', phone ? 'min-h-11 gap-1.5 px-2.5 text-xs' : 'size-10', selected ? 'bg-surface shadow-sm ring-1 ring-line' : 'hover:bg-hover')}
      data-testid={testId}>
      {selected && !phone && <span aria-hidden className="absolute top-2 bottom-2 -left-1 w-0.5 rounded-full bg-accent" />}
      {children}
      {phone && name && <span className={selected ? 'font-medium text-ink' : 'text-muted'}>{name}</span>}
    </button>
  )
}
