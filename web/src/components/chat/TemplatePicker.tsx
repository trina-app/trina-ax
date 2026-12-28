// The template picker (docs/design/artifacts.md §10.2; decision docs/decisions/20261209-artifacts-template-picker.md):
// the AI's own ask_user card whose options are artifact templates (AskUserRequest.templates, added by the server). One
// card per template, grouped by kind: a small static preview (web/public/artifact-templates/<id>.png, drawn once by
// scripts/artifacts/template-previews.ts; the kind's icon when there is none), its name and its layouts. One press
// answers with the template id, as the AI's other single-choice questions do; the last row is "템플릿 없이"
// (free-form). Skip leaves it to the AI. The team's own templates (`team: true`, saved from artifacts) come first, under
// "우리 팀", with their kind's icon (no preview file is drawn for them). With `templateBrand`, the brand the artifact will be
// drawn with (the chat's project's own kit, else the team's; decision 20261214-artifacts-project-brand) is a line above
// the cards and a band in its colours on each preview.
import clsx from 'clsx'
import { ArrowRight, CodeXml, FileText, LayoutDashboard, LayoutTemplate, Presentation, Users } from 'lucide-react'
import { useState } from 'react'
import { ASK_TEMPLATE_FREE, type ArtifactDocKind, type TurnRequest } from '@mycel/shared/api'
import { KIND_LABEL } from '../../lib/artifactDocs'
import { LAYOUT_WORDS } from '../../lib/templateLayouts'
import { useT, type MessageKey } from '../../i18n'
import { Button } from '../ui'

type AskUser = Extract<TurnRequest, { kind: 'ask_user' }>
type Card = NonNullable<AskUser['templates']>[number]
const ICON: Record<ArtifactDocKind, typeof Presentation> = { slides: Presentation, document: FileText, dashboard: LayoutDashboard, page: CodeXml }
const KINDS: ArtifactDocKind[] = ['slides', 'document', 'dashboard']
/** how many layout names a card lists before "+n" */
const LAYOUTS_SHOWN = 4

/** The static preview of a slide template, or its kind's icon (documents and dashboards have no preview file yet, so
 * none is asked for; a slide preview that fails to load shows the icon too). */
function Preview({ card, brand }: { card: Card; brand?: AskUser['templateBrand'] }) {
  const [failed, setFailed] = useState(false)
  const Icon = ICON[card.kind]
  return (
    <span className="relative block aspect-video w-full overflow-hidden rounded-md border border-line-soft bg-subtle">
      {card.kind === 'slides' && !failed && /^[A-Za-z0-9_-]{1,60}$/.test(card.id) ? (
        <img src={`/artifact-templates/${card.id}.png`} alt="" loading="lazy" draggable={false} className="size-full object-cover" onError={() => setFailed(true)} data-testid="template-preview" />
      ) : (
        <span className="flex size-full items-center justify-center text-faint"><Icon size={22} aria-hidden /></span>
      )}
      {/* the brand it will be drawn with (the chat's project's own kit, else the team's): a band in its two colours */}
      {brand && (
        <span className="absolute inset-x-0 bottom-0 flex h-1.5" aria-hidden data-testid="template-preview-brand">
          <span className="flex-[3]" style={{ background: brand.brand }} />
          <span className="flex-1" style={{ background: brand.brand2 }} />
        </span>
      )}
    </span>
  )
}

export function TemplatePicker({ r, busy, picked, error, onPick, onSkip, titleId }: {
  r: AskUser
  busy: boolean
  picked: string | undefined
  error: string | null
  onPick: (value: string) => void
  onSkip: () => void
  titleId: string
}) {
  const t = useT()
  const cards = r.templates ?? []
  const free = (r.options ?? []).find((o) => o.value === ASK_TEMPLATE_FREE)
  const layoutWords = (ls: readonly string[]) => ls.filter((l) => LAYOUT_WORDS.has(l)).map((l) => t(`templatePicker.layout.${l}` as MessageKey))
  const team = cards.filter((c) => c.team)
  const builtIn = cards.filter((c) => !c.team)
  const card = (c: Card) => {
    const words = layoutWords(c.layouts)
    const shown = words.slice(0, LAYOUTS_SHOWN)
    const more = words.length - shown.length
    const on = busy && picked === c.id
    return (
      <button
        key={c.id}
        type="button"
        disabled={busy}
        aria-busy={on ? true : undefined}
        onClick={() => onPick(c.id)}
        title={words.join(' · ')}
        className={clsx(
          'group flex min-w-0 flex-col gap-1.5 rounded-xl border p-1.5 text-left transition-[background-color,border-color,translate] duration-150 ease-[var(--ease-out-soft)] disabled:cursor-not-allowed disabled:opacity-60',
          on ? 'border-accent bg-accent-soft' : 'border-line hover:-translate-y-px hover:border-line-strong hover:bg-hover',
        )}
        data-testid="template-option"
        data-value={c.id}
        data-team={c.team ? '' : undefined}
      >
        <Preview card={c} brand={r.templateBrand} />
        <span className="min-w-0 px-0.5 pb-0.5">
          <span className="block truncate text-sm font-medium">{c.name}</span>
          <span className="block truncate text-xs text-muted">
            {t(KIND_LABEL[c.kind])}
            {shown.length ? ` · ${shown.join(' · ')}${more > 0 ? ` +${more}` : ''}` : ''}
          </span>
        </span>
      </button>
    )
  }
  return (
    <div className="my-3 overflow-hidden rounded-2xl border border-line bg-surface shadow-pop animate-pop-in" role="group" aria-labelledby={titleId} data-testid="ask-card" data-origin="ai" data-kind="templates">
      {/* a short label, not a second question: the AI's own question follows it */}
      <div className="flex items-center gap-1.5 bg-subtle px-4 py-2 text-xs font-medium text-muted">
        <LayoutTemplate size={14} className="text-accent-text" aria-hidden /> {t('templatePicker.title')}
      </div>
      <div className="space-y-3 px-4 pt-3 pb-3">
        <p id={titleId} className="whitespace-pre-wrap text-sm font-medium [overflow-wrap:anywhere]">{r.question}</p>
        {r.templateBrand && (
          <p className="flex items-center gap-1.5 text-xs text-muted" data-testid="template-brand" data-source={r.templateBrand.source}>
            <span className="flex shrink-0 -space-x-1" aria-hidden>
              <span className="size-3 rounded-full border border-line" style={{ background: r.templateBrand.brand }} />
              <span className="size-3 rounded-full border border-line" style={{ background: r.templateBrand.brand2 }} />
            </span>
            {t(r.templateBrand.source === 'project' ? 'templatePicker.brand.project' : 'templatePicker.brand.team')}
          </p>
        )}
        {/* the team's own templates first (saved from artifacts: decision 20261214-artifacts-team-templates), then the
            built-in ones by kind */}
        {team.length > 0 && (
          <div className="space-y-1.5" data-testid="template-group-team">
            <p className="flex items-center gap-1 text-xs font-medium text-muted"><Users size={12} aria-hidden />{t('templatePicker.team')}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{team.map(card)}</div>
          </div>
        )}
        {KINDS.map((kind) => {
          const list = builtIn.filter((c) => c.kind === kind)
          if (!list.length) return null
          return (
            <div key={kind} className="space-y-1.5">
              {/* one kind only: its name is in each card already (unless the team's group is above it) */}
              {(team.length > 0 || new Set(builtIn.map((c) => c.kind)).size > 1) && <p className="text-xs font-medium text-muted">{t(KIND_LABEL[kind])}</p>}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{list.map(card)}</div>
            </div>
          )
        })}
      </div>
      <div className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        {error && <span role="alert" className="mr-auto text-xs text-danger">{error}</span>}
        <Button size="sm" variant="ghost" className={clsx(!error && 'mr-auto')} disabled={busy} onClick={onSkip}>
          {t('ask.skip')}
        </Button>
        {free && (
          <Button size="sm" variant="secondary" disabled={busy} busy={busy && picked === free.value} onClick={() => onPick(free.value)} data-testid="template-free">
            {t('templatePicker.free')} <ArrowRight size={14} aria-hidden />
          </Button>
        )}
      </div>
    </div>
  )
}
