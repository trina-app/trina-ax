// "슬랙에 보내기" (docs/SLACK.md "Send to Slack"; server/src/integrations/slack/send.ts): a finished answer (⋯ under it,
// components/chat/Messages.tsx) or a team file (its ⋯ in Files, pages/Files.tsx) goes to a Slack channel as a card. One
// dialog for the app (SendToSlackHost, App.tsx): the channels my linked Slack account and the app are both in, a
// preview of the card ("<me> shared", the title, a short excerpt, "Open in Trina"), 취소 and 보내기. 보내기 sends it:
// the press is the approval (docs/decisions/20261210-answer-share-just-sends.md), nothing asks again. A
// confidential chat is never sent (the server refuses; Messages.tsx leaves the action out there). Only for someone
// with a linked Slack account (useSlackLinked): nobody else sees the action.
import { ExternalLink } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { create } from 'zustand'
import { SLACK, type SlackChannel, type SlackSendBody } from '@mycel/shared/api'
import { useLocale, useT } from '../i18n'
import { api, errorText, isApiError, type ApiError } from '../lib/api'
import { useMeStrict } from '../store/session'
import { toast } from '../store/ui'
import { Button, inputCls, Modal, Spinner } from './ui'

/** Do I have a linked Slack account? Asked once per window (Settings › Connectors › Slack tells it again on a change). */
const useSlackLink = create<{ linked: boolean | null; asked: boolean }>(() => ({ linked: null, asked: false }))
export const setSlackLinked = (linked: boolean) => useSlackLink.setState({ linked, asked: true })
export function useSlackLinked(): boolean {
  const linked = useSlackLink((s) => s.linked)
  useEffect(() => {
    if (useSlackLink.getState().asked) return
    useSlackLink.setState({ asked: true })
    api.call(SLACK.mySlack).then((m) => useSlackLink.setState({ linked: !!m.link && m.available }), () => useSlackLink.setState({ linked: false }))
  }, [])
  return linked === true
}

/** what goes, and what the preview shows of it (the server builds the card itself) */
export interface SlackSendTarget { item: SlackSendBody['item']; title: string; excerpt?: string }
const useHost = create<{ open: (SlackSendTarget & { seq: number }) | null; seq: number }>(() => ({ open: null, seq: 0 }))
export const openSendToSlack = (target: SlackSendTarget) => useHost.setState((s) => ({ open: { ...target, seq: s.seq + 1 }, seq: s.seq + 1 }))
export function SendToSlackHost() {
  const open = useHost((s) => s.open)
  if (!open) return null
  return <SendToSlackDialog key={open.seq} target={open} onClose={() => useHost.setState({ open: null })} />
}

const EXCERPT = 200

function SendToSlackDialog({ target, onClose }: { target: SlackSendTarget; onClose: () => void }) {
  const t = useT(), locale = useLocale()
  const me = useMeStrict().user
  const id = useId()
  const [channels, setChannels] = useState<SlackChannel[] | null>(null)
  const [channel, setChannel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.call(SLACK.slackChannels).then((r) => { setChannels(r.items); setChannel(r.items[0]?.id ?? '') }, (e) => { setChannels([]); setError(errorText(e, locale, t('error.network'))) })
  }, [locale, t])
  const why = (e: unknown) => {
    const reason = isApiError(e, 'conflict') ? (e as ApiError).body.params?.reason : null
    if (reason === 'slack_confidential') return t('slackSend.confidential')
    if (reason === 'slack_channel') return t('slackSend.channelGone')
    if (reason === 'slack_not_linked') return t('slackSend.notLinked')
    return errorText(e, locale, t('error.network'))
  }
  const send = async () => {
    if (!channel) return
    setBusy(true); setError(null)
    try {
      await api.call(SLACK.sendToSlack, { body: { channel, item: target.item } })
      const name = channels?.find((c) => c.id === channel)?.name ?? ''
      toast({ level: 'success', text: t('slackSend.sent', { channel: name }) })
      onClose()
    } catch (e) { setError(why(e)) }
    finally { setBusy(false) }
  }
  const excerpt = target.excerpt ? (target.excerpt.length > EXCERPT ? `${target.excerpt.slice(0, EXCERPT - 1)}…` : target.excerpt) : ''
  const footer = (
    <>
      <Button variant="ghost" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
      <Button variant="primary" onClick={() => void send()} disabled={busy || !channel} data-testid="slack-send-go">{busy ? <Spinner /> : null}{t('slackSend.send')}</Button>
    </>
  )
  return (
    <Modal open onClose={onClose} title={t('slackSend.title')} footer={footer}>
      <div className="flex flex-col gap-4" data-testid="slack-send">
        <p className="text-sm text-muted">{t(target.item.kind === 'answer' ? 'slackSend.leadAnswer' : 'slackSend.leadFile')}</p>
        {channels === null ? <Spinner /> : channels.length ? (
          <div className="flex items-center gap-3">
            <label htmlFor={`${id}-ch`} className="shrink-0 text-sm font-medium">{t('slackSend.channel')}</label>
            <select id={`${id}-ch`} className={inputCls} value={channel} onChange={(e) => setChannel(e.target.value)} disabled={busy} data-testid="slack-send-channel">
              {channels.map((c) => <option key={c.id} value={c.id}>{c.private ? '🔒 ' : '# '}{c.name}</option>)}
            </select>
          </div>
        ) : !error && <p className="text-sm" data-testid="slack-send-no-channel">{t('slackSend.noChannel')}</p>}
        {channels && channels.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">{t('slackSend.preview')}</p>
            <div className="rounded-lg border border-line p-3 text-sm" data-testid="slack-send-preview">
              <p className="text-xs text-muted">{t('slackSend.sentBy', { name: me.name })}</p>
              {target.title && <p className="mt-1 font-medium break-words">{target.title}</p>}
              {excerpt && <p className="mt-1 text-muted break-words">{t('slackSend.answerFrom')} · “{excerpt}”</p>}
              <span className="mt-2 inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-xs"><ExternalLink size={12} aria-hidden />{t('slackSend.open')}</span>
            </div>
            <p className="mt-2 text-xs text-muted">{t('slackSend.access')}</p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-danger" data-testid="slack-send-error">{error}</p>}
      </div>
    </Modal>
  )
}
