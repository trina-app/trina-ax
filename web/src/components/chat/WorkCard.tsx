// The work card beside a chat (plan docs/AGENTS/plan/20261209-2334-shared-chat-3c.md; the rules: lib/workCard.ts).
// Read only: the chat's folder with its newest files (a row opens the file beside the chat; "Show in folder" opens Files
// there) and, in a shared chat, who has the chat open now (GET /api/chats/:id/viewers, read every 15 s while the card is
// shown and when the window comes back; nothing when it fails). Never in a chat only I see.
// - Floating (`WorkCardFloat`): in the chat's right margin when there is room; ⌄ folds it, remembered on this device.
// - Otherwise a header button (`WorkCardButton`): a popover under it on a computer, a sheet on a phone. Folded with room
//   to float, the same button brings the floating card back.
import clsx from 'clsx'
import { ChevronDown, NotebookText, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { UserRef } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { useFolderName } from '../../lib/folderLabels'
import { openFilePreview, openTeamFile } from '../../lib/sidePanel'
import { aiName } from '../../lib/tabs'
import { VIEWERS_SHOWN, WORK_CARD_GAP, WORK_CARD_W, type WorkFile } from '../../lib/workCard'
import { useT } from '../../i18n'
import { FaceStack } from '../FaceStack'
import { IconButton, Modal } from '../ui'
import { Tooltip } from '../Tooltip'
import { FileKindIcon } from './TeamFilePicker'

/** how often who has the chat open is read again while the card shows */
export const VIEWERS_EVERY_MS = 15_000
/** the card folded on this device (localStorage; about the app, not the person) */
export const WORK_CARD_FOLDED_KEY = 'mycel.workCard.folded'

export type WorkCardData = {
  chatId: string
  files: WorkFile[]
  /** the folder "Show in folder" opens; null: none */
  folder: string | null
  /** a shared chat: who has it open now is asked; false: a chat only I see (no such section) */
  shared: boolean
  meId: string
}

export function useWorkCardFolded(): [boolean, (v: boolean) => void] {
  const [folded, setFolded] = useState(() => { try { return localStorage.getItem(WORK_CARD_FOLDED_KEY) === '1' } catch { return false } })
  const set = (v: boolean) => {
    setFolded(v)
    try { if (v) localStorage.setItem(WORK_CARD_FOLDED_KEY, '1'); else localStorage.removeItem(WORK_CARD_FOLDED_KEY) } catch { /* storage blocked */ }
  }
  return [folded, set]
}

/** Who else has the chat open now, while `on`; null until known and after a failure (the card then says nothing about
 * who is here, never "only you"). */
export function useChatWatchers(chatId: string, on: boolean): UserRef[] | null {
  const [people, setPeople] = useState<UserRef[] | null>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    setPeople(null)
    const read = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      api.call(API.chatWatchers, { params: { id: chatId } }).then((r) => live && setPeople(r.people), () => live && setPeople(null))
    }
    read()
    const timer = setInterval(read, VIEWERS_EVERY_MS)
    const back = () => { if (document.visibilityState === 'visible') read() }
    document.addEventListener('visibilitychange', back)
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', back) }
  }, [chatId, on])
  return on ? people : null
}

/** The card's sections. `look`: 'card' (floating or a popover) or 'sheet' (a phone, larger rows). */
function WorkCardBody({ data, viewers, look, onLeave }: { data: WorkCardData; viewers: UserRef[] | null; look: 'card' | 'sheet'; onLeave?: () => void }) {
  const t = useT()
  const folderName = useFolderName()
  const open = (f: WorkFile) => {
    if (f.chatFileId) openFilePreview({ source: 'chat', chatId: data.chatId, fileId: f.chatFileId, name: f.name })
    else openTeamFile(f.path, null, data.chatId)
    onLeave?.()
  }
  const byWords = (f: WorkFile) => (f.by.kind === 'ai' ? aiName(t) : f.by.user?.id === data.meId ? t('chat.workCard.byMe') : t('chat.workCard.byPerson', { name: f.by.user?.name ?? t('chat.workCard.someone') }))
  const names = (viewers ?? []).slice(0, VIEWERS_SHOWN).map((p) => p.name).join(' · ')
  const row = look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-8 text-label'
  return (
    <>
      <section className="border-t border-line py-2.5 first:border-t-0" data-testid="work-card-folder">
        <h3 className="mb-1 truncate text-meta text-faint">
          {data.folder != null ? t('chat.workCard.folder', { name: folderName(data.folder) }) : t('chat.workCard.files')}
        </h3>
        {data.files.length ? (
          <ul>
            {data.files.map((f) => (
              <li key={f.key}>
                <button type="button" onClick={() => open(f)} className={clsx('flex w-full min-w-0 items-center gap-2 rounded-md px-1 text-left text-ink hover:bg-hover', row)} title={f.name} data-testid="work-card-file">
                  <FileKindIcon name={f.name} size={15} />
                  <span className="min-w-0 truncate">{f.name}</span>
                  <span className="ml-auto max-w-[40%] shrink-0 truncate pl-1.5 text-meta text-faint" data-testid="work-card-file-by">{byWords(f)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-label text-muted" data-testid="work-card-no-files">{t('chat.workCard.noFiles')}</p>
        )}
        {data.folder != null && (
          <Link to={`/files?path=${encodeURIComponent(data.folder)}`} onClick={onLeave} className={clsx('mt-1 inline-flex items-center font-medium text-accent-text hover:underline', look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-7 text-label')} data-testid="work-card-open-folder">
            {t('chat.workCard.openFolder')}<span aria-hidden className="ml-1">›</span>
          </Link>
        )}
      </section>
      {data.shared && viewers && (
        <section className="border-t border-line py-2.5" data-testid="work-card-viewers">
          <h3 className="mb-1.5 text-meta text-faint">{t('chat.workCard.viewers')}</h3>
          {viewers.length ? (
            <p className="flex min-w-0 items-center gap-2 text-label text-ink" data-testid="work-card-viewing">
              <FaceStack people={viewers} count={viewers.length} on="surface" testId="work-card-viewers" />
              <span className="h-2 w-2 shrink-0 rounded-full bg-ok" aria-hidden />
              <span className="min-w-0 truncate">
                {viewers.length > VIEWERS_SHOWN ? t('chat.workCard.viewingMore', { names, n: viewers.length - VIEWERS_SHOWN }) : t('chat.workCard.viewing', { names })}
              </span>
            </p>
          ) : (
            <p className="text-label text-muted" data-testid="work-card-only-me">{t('chat.workCard.onlyMe')}</p>
          )}
        </section>
      )}
    </>
  )
}

function CardFrame({ children, head, className, testId }: { children: ReactNode; head: ReactNode; className?: string; testId: string }) {
  const t = useT()
  return (
    <aside aria-label={t('chat.workCard.title')} className={clsx('rounded-2xl border border-line bg-surface px-3.5 pt-1.5 pb-1 shadow-md', className)} style={{ width: WORK_CARD_W }} data-testid={testId}>
      <div className="flex h-9 items-center gap-1.5">
        <h2 className="min-w-0 flex-1 truncate text-label font-semibold text-ink">{t('chat.workCard.title')}</h2>
        {head}
      </div>
      {children}
    </aside>
  )
}

/** The card in the chat's right margin (its area is `relative`). */
export function WorkCardFloat({ data, onFold }: { data: WorkCardData; onFold: () => void }) {
  const t = useT()
  const viewers = useChatWatchers(data.chatId, data.shared)
  return (
    <div className="pointer-events-none absolute top-0 right-0 z-10" style={{ padding: WORK_CARD_GAP }}>
      <CardFrame testId="work-card" className="pointer-events-auto"
        head={<IconButton label={t('chat.workCard.fold')} compact onClick={onFold} data-testid="work-card-fold"><ChevronDown size={15} aria-hidden /></IconButton>}>
        <WorkCardBody data={data} viewers={viewers} look="card" />
      </CardFrame>
    </div>
  )
}

/** The header's button: brings a folded card back where it can float; else a popover (a computer) or a sheet (a phone). */
export function WorkCardButton({ data, phone, canFloat, onUnfold }: { data: WorkCardData; phone: boolean; canFloat: boolean; onUnfold: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const viewers = useChatWatchers(data.chatId, open && data.shared)
  // a popover closes on a press outside it and on Escape (focus back to the button)
  useEffect(() => {
    if (!open || phone) return
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key) }
  }, [open, phone])
  // room came (a wider window): the floating card takes over
  useEffect(() => { if (canFloat) setOpen(false) }, [canFloat])
  const label = t('chat.workCard.title')
  const press = () => (canFloat ? onUnfold() : setOpen((v) => !v))
  return (
    <span ref={wrap} className="relative shrink-0">
      <Tooltip label={label}>
      <button ref={button} type="button" onClick={press} aria-label={label} aria-expanded={canFloat ? undefined : open} aria-haspopup={canFloat ? undefined : 'dialog'}
        className={clsx('inline-flex items-center gap-1.5 rounded-md text-muted hover:bg-hover hover:text-ink', phone ? 'justify-center p-3' : 'h-8 px-2 text-label font-medium', open && 'bg-hover text-ink')}
        data-testid="work-card-button">
        <NotebookText size={phone ? 20 : 16} aria-hidden />
        {/* the word too where the header has room (a narrow computer window: the icon, its name on hover) */}
        {!phone && <span className="max-lg:hidden">{label}</span>}
      </button>
      </Tooltip>
      {open && !phone && (
        <div className="absolute top-full right-0 z-30 mt-1.5">
          <CardFrame testId="work-card-popover" className="shadow-pop"
            head={<IconButton label={t('common.close')} compact onClick={() => { setOpen(false); button.current?.focus() }} data-testid="work-card-close"><X size={15} aria-hidden /></IconButton>}>
            <WorkCardBody data={data} viewers={viewers} look="card" onLeave={() => setOpen(false)} />
          </CardFrame>
        </div>
      )}
      {phone && (
        <Modal open={open} onClose={() => setOpen(false)} title={label} returnTo={button.current}>
          <div data-testid="work-card-sheet" className="-my-2.5">
            <WorkCardBody data={data} viewers={viewers} look="sheet" onLeave={() => setOpen(false)} />
          </div>
        </Modal>
      )}
    </span>
  )
}
