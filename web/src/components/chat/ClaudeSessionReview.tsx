// The review of a Claude Code session's summary before it is sent (docs/AGENTS/plan/
// 20261207-0954-continue-claude-session.md, 20261208-0220-claude-session-home.md; docs/ASKS.md `ui.chat.claudeSession`):
// the desktop app makes the summary (`load`: terminalChat.claudeSummary in a chat, claudeSummaryById from Home; no AI),
// the person reads and edits it as plain text, and only on Continue does it go, as the first message's
// `claude-code-session.txt` with a short line the app wrote (provenance APP; `onSend`, then sendClaudeSession). Cancel
// sends nothing.
import { useEffect, useState } from 'react'
import type { Attachment } from '@mycel/shared/api'
import { api, errorText } from '../../lib/api'
import { pastedTextFile } from '../../lib/longPaste'
import { APP, type Provenance } from '../../lib/provenance'
import { uploadFile } from '../../lib/upload'
import { CLAUDE_SESSION_FILE, claudeSessionText, type ClaudeSessionSummary } from '../../lib/claudeSessionText'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { Button, inputCls, Modal, WaitLine } from '../ui'

/** The reviewed file into `chatId`, then the app's line with it as one message (provenance APP) */
export async function sendClaudeSession(chatId: string, text: string, file: File, send: (text: string, attachments: Attachment[], provenance: Provenance) => Promise<unknown>): Promise<void> {
  const r = await uploadFile(file, { kind: 'attachment', chatId, name: file.name }, { client: api })
  if (r.kind !== 'attachment') throw new Error('unexpected upload result')
  await send(text, [r.attachment], APP)
}

export function ClaudeSessionReview({ load, onSend, onClose }: {
  /** the session's summary (null: it could not be read); read once, when the review opens */
  load: () => Promise<ClaudeSessionSummary | null>
  /** Continue: the app's line and the reviewed text as `claude-code-session.txt` (sendClaudeSession sends them) */
  onSend: (text: string, file: File) => Promise<unknown>
  onClose: () => void
}) {
  const t = useT()
  const locale = useLocale()
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void load().then((s) => {
      if (!live) return
      if (!s) { setFailed(true); return }
      setText(claudeSessionText(s, {
        title: t('claudeSession.label.title'), goal: t('claudeSession.label.goal'), files: t('claudeSession.label.files'),
        commands: t('claudeSession.label.commands'), stopped: t('claudeSession.label.stopped'),
        branch: t('claudeSession.label.branch'), truncated: t('claudeSession.label.truncated'),
      }))
    }, () => { if (live) setFailed(true) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const send = async () => {
    if (busy || !text?.trim()) return
    setBusy(true)
    try {
      await onSend(t('claudeSession.message'), pastedTextFile(text, CLAUDE_SESSION_FILE))
      onClose()
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={onClose} title={t('claudeSession.reviewTitle')} width={600}
      footer={
        <div className="flex flex-wrap justify-end gap-2" data-testid="claude-session-review-confirm">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" busy={busy} disabled={!text?.trim()} onClick={() => void send()} data-testid="claude-session-send">{t('claudeSession.continue')}</Button>
        </div>
      }
    >
      <div className="space-y-3" data-testid="claude-session-review">
        {failed ? (
          <p className="text-sm text-muted" role="status">{t('claudeSession.failed')}</p>
        ) : text === null ? (
          <WaitLine text={t('claudeSession.loading')} />
        ) : (
          <label className="block">
            <span className="sr-only">{t('claudeSession.textLabel')}</span>
            <textarea className={`${inputCls} h-auto min-h-64 resize-y py-2 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} data-autofocus data-testid="claude-session-text" />
          </label>
        )}
        <p className="text-xs text-muted">{t('claudeSession.note')}</p>
      </div>
    </Modal>
  )
}
