// The setup steps' one question about 대화 (docs/decisions/20261213-team-chat-switch.md): "팀원끼리 대화도 Trina에서
// 할까요?" with its hint and one switch, on the invite step (a computer and a phone: the invite step is on both). ON by
// default (a new team starts `shown`, admin/team-chat.ts); a skip keeps what it is. A press saves at once (the team
// setting `teamChat`, the same one Admin › Team settings › Team chat switches): off hides 대화 in every app and the
// server refuses it; nothing is deleted. The owner's setup window lets this one setting through without a step-up
// (routes/admin.ts updateSettings).
import { useState } from 'react'
import { API } from '@mycel/shared/api'
import { api, errorText } from '../../lib/api'
import { useLocale, useT } from '../../i18n'
import { useMe, useSession } from '../../store/session'
import { toast } from '../../store/ui'
import { Switch } from '../ui'

export function TeamChatQuestion() {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  // what the team has now (Me.team.teamChat: `hidden` or `off`, nothing while shown); the press shows at once, a failure puts it back
  const [mine, setMine] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  // (only `off` reads as off: a team the 12-09 default set to `hidden` has not chosen, docs/decisions/
  // 20261213-team-chat-switch.md)
  const on = mine ?? me?.team?.teamChat !== 'off'
  const change = async (v: boolean) => {
    setMine(v)
    setBusy(true)
    try {
      await api.call(API.updateSettings, { body: { teamChat: v ? 'shown' : 'off' } })
      // the rail and the tabs follow (Me.team.teamChat); the server tells the other windows (team_chat_changed)
      await useSession.getState().refreshMe().catch(() => {})
    } catch (e) {
      setMine(!v)
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setBusy(false)
    }
  }
  const id = 'welcome-team-chat'
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-line px-4 py-3" data-testid="welcome-team-chat" data-on={on ? 'true' : 'false'}>
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm font-medium">{t('welcome.teamChat.question')}</label>
        <p className="mt-0.5 text-label text-muted" id={`${id}-desc`}>{t('welcome.teamChat.hint')}</p>
      </div>
      <div className="shrink-0 pt-0.5">
        <Switch id={id} external describedBy={`${id}-desc`} checked={on} disabled={busy} onChange={(v) => void change(v)} label={t('welcome.teamChat.question')} testId="welcome-team-chat-switch" />
      </div>
    </div>
  )
}
