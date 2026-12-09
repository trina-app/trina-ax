// Home's "Continue from Claude Code on this computer" (docs/AGENTS/plan/20261208-0220-claude-session-home.md): in the
// desktop app, the person's recent Claude Code sessions from any folder (terminalChat.recentClaudeSessions). A discovery
// list: nothing shows without the bridge method or when there is no session. One click opens the review
// (ClaudeSessionReview.tsx); Continue there makes a new chat of mine, links the session's folder to it (the app finds
// the folder from the session itself: linkClaudeSessionFolder), and only then sends the reviewed text, so the AI does
// not ask for the folder. It is in 더보기 (pages/More.tsx), on a computer only, never a guest's; it left Home with the
// simpler member screens (docs/decisions/20261209-simple-member-ui.md).
import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, API } from '../../lib/api'
import { desktop } from '../../lib/desktop'
import { formatRelative } from '../../lib/format'
import { sessionLabel, type RecentClaudeSession } from '../../lib/claudeSessionText'
import { rememberChat } from '../../lib/teamAttach'
import { useLocale, useT } from '../../i18n'
import { useChats } from '../../store/chats'
import { canChooseEngine, useMeStrict } from '../../store/session'
import { ClaudeSessionReview, sendClaudeSession } from '../chat/ClaudeSessionReview'

/** the sessions Home lists: those started in the CLI in a terminal, not an SDK program's or another app's runs */
export const terminalOnly = <S extends { source: 'cli' | 'other' }>(list: readonly S[]): S[] => list.filter((s) => s.source === 'cli')

/** `always`: say so when there is no session (더보기's page, where it is the page's one content) */
export function ClaudeSessionsHome({ always = false }: { always?: boolean } = {}) {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const navigate = useNavigate()
  const id = useId()
  const bridge = desktop()?.terminalChat
  const [sessions, setSessions] = useState<RecentClaudeSession[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  // the chat made for a session whose send then failed: Continue again uses it, not one more empty chat
  const made = useRef<{ session: string; chatId: string } | null>(null)
  useEffect(() => {
    const list = bridge?.recentClaudeSessions
    if (!list) return
    let live = true
    // only sessions started in the CLI in a terminal (an app before this lists the others too, marked `other`:
    // docs/decisions/20261208-claude-sessions-terminal-only.md)
    void list().then((r) => { if (live) setSessions(terminalOnly(r)) }, () => {})
    return () => { live = false }
  }, [bridge])
  const byId = bridge?.claudeSummaryById
  if (!byId) return null
  if (!sessions.length)
    return always ? (
      <section aria-labelledby={`${id}-title`} data-testid="home-claude-sessions">
        <h2 id={`${id}-title`} className="px-2 pb-1 text-xs text-muted">{t('claudeSession.homeTitle')}</h2>
        <p className="px-2 py-2 text-sm text-muted" data-testid="claude-sessions-none">{t('more.claudeNone')}</p>
      </section>
    ) : null

  /** create (no message yet) → link the session's folder → upload the file and send → open the chat */
  const start = async (sessionId: string, text: string, file: File) => {
    const prefs = me.user.prefs
    const engine = canChooseEngine(me) ? { engine: prefs.engine, model: prefs.model ?? undefined, ...(prefs.effort ? { effort: prefs.effort } : {}) } : {}
    const chats = useChats.getState()
    let chatId = made.current?.session === sessionId ? made.current.chatId : null
    if (!chatId) {
      const chat = await api.call(API.createChat, { body: { projectId: null, ...engine } })
      chats.upsertChat(chat)
      chatId = chat.id
      made.current = { session: sessionId, chatId }
      // false or a failure: the chat goes on without a folder (the AI asks for one)
      await bridge?.linkClaudeSessionFolder?.(chatId, sessionId).catch(() => false)
    }
    const to = chatId
    await sendClaudeSession(to, text, file, (content, attachments, provenance) =>
      chats.send({ chatId: to, content, provenance, attachments, author: { id: me.user.id, name: me.user.name }, projectId: null, ...engine }))
    made.current = null
    rememberChat(me.user.id, to)
    navigate(`/c/${to}`)
  }

  return (
    <section className={always ? undefined : 'mt-6'} aria-labelledby={`${id}-title`} data-testid="home-claude-sessions">
      <h2 id={`${id}-title`} className="px-2 pb-1 text-xs text-muted">{t('claudeSession.homeTitle')}</h2>
      <ul>
        {sessions.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => setPicked(s.id)} className="flex min-h-9 w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-hover" data-testid="home-claude-session">
              <span className="w-full truncate text-sm text-ink">{sessionLabel(s, t('claudeSession.untitled'))}</span>
              <span className="w-full truncate text-xs text-muted">
                {[s.folderName, formatRelative(s.updatedAt, locale), s.branch, s.source === 'other' ? t('claudeSession.other') : ''].filter(Boolean).join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {picked && <ClaudeSessionReview load={() => byId(picked)} onSend={(text, file) => start(picked, text, file)} onClose={() => setPicked(null)} />}
    </section>
  )
}
