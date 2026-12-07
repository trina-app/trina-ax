// Continue a local Claude Code CLI session in this chat (desktop app only; docs/AGENTS/plan/
// 20261207-0954-continue-claude-session.md): a quiet button next to the folder chip lists the sessions of the chat's
// linked folder (desktop terminalChat.claudeSessions), and an offer card in a chat with no messages yet names the most
// recent one (updated within 24 h). Either opens the review (ClaudeSessionReview.tsx), where the person reads and edits
// the summary before anything is sent. Nothing shows without the bridge method or when the folder has no session.
import { TerminalSquare } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Attachment } from '@mycel/shared/api'
import { desktop } from '../../lib/desktop'
import { formatRelative } from '../../lib/format'
import type { Provenance } from '../../lib/provenance'
import { recentSession, sessionLabel, type ClaudeSessionInfo } from '../../lib/claudeSessionText'
import { useLocale, useT } from '../../i18n'
import { Button, Modal } from '../ui'
import { Tooltip } from '../Tooltip'
import { ClaudeSessionReview } from './ClaudeSessionReview'

type Send = (text: string, attachments: Attachment[], provenance: Provenance) => Promise<unknown>

/** The sessions of the chat's linked folder, read again when the folder chip changes (a folder linked or changed) */
function useClaudeSessions(on: boolean): ClaudeSessionInfo[] {
  const bridge = desktop()?.terminalChat
  const list = on ? bridge?.claudeSessions : undefined
  const [sessions, setSessions] = useState<ClaudeSessionInfo[]>([])
  useEffect(() => {
    if (!bridge || !list) { setSessions([]); return }
    let live = true
    const read = () => void list().then((r) => { if (live) setSessions(r.folder ? r.sessions : []) }, () => { if (live) setSessions([]) })
    read()
    let folder: string | null | undefined
    const off = bridge.onChip((c) => { if (c.name !== folder) { folder = c.name; read() } })
    return () => { live = false; off() }
  }, [bridge, list])
  return sessions
}

function SessionRow({ s, onPick }: { s: ClaudeSessionInfo; onPick: () => void }) {
  const t = useT()
  const locale = useLocale()
  return (
    <li>
      <button type="button" onClick={onPick} className="flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left hover:bg-hover" data-testid="claude-session-row">
        <span className="truncate text-sm text-ink">{sessionLabel(s, t('claudeSession.untitled'))}</span>
        <span className="truncate text-xs text-muted">
          {[formatRelative(s.updatedAt, locale), s.branch, s.source === 'other' ? t('claudeSession.other') : ''].filter(Boolean).join(' · ')}
        </span>
      </button>
    </li>
  )
}

/** The header button and its list. `on`: this chat may take a session (the person's own private chat, not a guest) */
export function ClaudeSessionPicker({ on, chatId, onSend }: { on: boolean; chatId: string; onSend: Send }) {
  const t = useT()
  const sessions = useClaudeSessions(on)
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  if (!on || !sessions.length) return null
  return (
    <>
      <Tooltip label={t('claudeSession.picker')}>
        <button type="button" onClick={() => setOpen(true)} aria-label={t('claudeSession.picker')} aria-haspopup="dialog"
          className="inline-flex shrink-0 items-center rounded-md px-1.5 py-1 text-muted hover:bg-hover hover:text-ink pointer-coarse:min-h-11"
          data-testid="claude-session-picker">
          <TerminalSquare size={14} aria-hidden />
        </button>
      </Tooltip>
      <Modal open={open} onClose={() => setOpen(false)} title={t('claudeSession.listTitle')}>
        <ul className="-mx-2 space-y-0.5" data-testid="claude-session-list">
          {sessions.map((s) => <SessionRow key={s.id} s={s} onPick={() => { setOpen(false); setPicked(s.id) }} />)}
        </ul>
      </Modal>
      {picked && <ClaudeSessionReview id={picked} chatId={chatId} onSend={onSend} onClose={() => setPicked(null)} />}
    </>
  )
}

const DISMISSED = 'claudeSession.dismissed'
const dismissed = (chatId: string): boolean => { try { return sessionStorage.getItem(`${DISMISSED}.${chatId}`) === '1' } catch { return false } }
const dismiss = (chatId: string) => { try { sessionStorage.setItem(`${DISMISSED}.${chatId}`, '1') } catch { /* private window: the card hides for this page only */ } }

/** The offer card in a chat with no messages yet, for a session of its folder updated within 24 h */
export function ClaudeSessionOffer({ on, chatId, onSend }: { on: boolean; chatId: string; onSend: Send }) {
  const t = useT()
  const locale = useLocale()
  const sessions = useClaudeSessions(on)
  const [hidden, setHidden] = useState(() => dismissed(chatId))
  const [review, setReview] = useState(false)
  useEffect(() => { setHidden(dismissed(chatId)) }, [chatId])
  const recent = on ? recentSession(sessions) : null
  if (!recent || hidden) return null
  return (
    <div className="rounded-xl border border-line bg-surface p-4" data-testid="claude-session-offer">
      <p className="text-sm text-ink">{t('claudeSession.offer', { title: sessionLabel(recent, t('claudeSession.untitled')), time: formatRelative(recent.updatedAt, locale) })}</p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => { dismiss(chatId); setHidden(true) }} data-testid="claude-session-fresh">{t('claudeSession.fresh')}</Button>
        <Button size="sm" variant="primary" onClick={() => setReview(true)} data-testid="claude-session-continue">{t('claudeSession.continue')}</Button>
      </div>
      {review && <ClaudeSessionReview id={recent.id} chatId={chatId} onSend={onSend} onClose={() => setReview(false)} />}
    </div>
  )
}
