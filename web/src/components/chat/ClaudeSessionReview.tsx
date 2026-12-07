// The review of a Claude Code session's summary before it is sent (docs/AGENTS/plan/
// 20261207-0954-continue-claude-session.md; docs/ASKS.md `ui.chat.claudeSession`): the desktop app makes the summary
// (terminalChat.claudeSummary, no AI), the person reads and edits it as plain text, and only on Continue does it go,
// as the first message's `claude-code-session.txt` with a short line the app wrote (provenance APP). Cancel sends
// nothing.
import { useEffect, useState } from 'react'
import type { Attachment } from '@mycel/shared/api'
import { api, errorText } from '../../lib/api'
import { desktop } from '../../lib/desktop'
import { pastedTextFile } from '../../lib/longPaste'
import { APP, type Provenance } from '../../lib/provenance'
import { uploadFile } from '../../lib/upload'
import { CLAUDE_SESSION_FILE, claudeSessionText } from '../../lib/claudeSessionText'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { Button, inputCls, Modal, WaitLine } from '../ui'

export function ClaudeSessionReview({ id, chatId, onSend, onClose }: {
  id: string
  chatId: string
  onSend: (text: string, attachments: Attachment[], provenance: Provenance) => Promise<unknown>
  onClose: () => void
}) {
  const t = useT()
  const locale = useLocale()
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const read = desktop()?.terminalChat?.claudeSummary
    if (!read) { setFailed(true); return }
    let live = true
    void read(id).then((s) => {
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
  }, [id])
  const send = async () => {
    if (busy || !text?.trim()) return
    setBusy(true)
    try {
      const file = pastedTextFile(text, CLAUDE_SESSION_FILE)
      const r = await uploadFile(file, { kind: 'attachment', chatId, name: file.name }, { client: api })
      if (r.kind !== 'attachment') throw new Error('unexpected upload result')
      await onSend(t('claudeSession.message'), [r.attachment], APP)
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
